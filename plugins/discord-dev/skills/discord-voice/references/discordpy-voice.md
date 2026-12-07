> Verified: 2026-12-07 against discord-api-docs@0a2391b (topics/opcodes-and-status-codes, change-log), discord.py@2.8.0a (commit 65232c3: pyproject.toml, discord/voice_client.py, voice_state.py, player.py, opus.py, abc.py, channel.py, examples/basic_voice.py) and the installed discord.py 2.7.1.

# discord.py voice

Read this when writing or debugging discord.py voice code. Runnable code: `examples/py/voice_bot.py`.

## Contents
1. Install and dependencies
2. Connecting
3. Playing audio
4. Reconnects and close codes
5. Receiving audio
6. Debugging

## 1. Install and dependencies

```
python -m pip install -U "discord.py[voice]"
```

The `voice` extra (pyproject) installs `PyNaCl>=1.6.0,<1.7` (transport encryption) and `davey>=0.1.0` (DAVE E2EE). Besides those:

| Piece | Why | Where |
|---|---|---|
| FFmpeg on PATH | `FFmpegPCMAudio` and `FFmpegOpusAudio` spawn it | System package; or pass `executable=` with a full path |
| libopus | Encoding PCM sources to Opus | Bundled for Windows (`discord/bin/libopus-0.x64.dll` / `x86`); on Linux and macOS install the system package. discord.py loads it with `ctypes.util.find_library('opus')`; call `discord.opus.load_opus(name)` if that fails, check with `discord.opus.is_loaded()` |

Version history that matters:
- **2.7**: DAVE support (`davey`), `VoiceClient.voice_privacy_code`.
- **2.7.1+**: constructing a `VoiceClient` raises `RuntimeError('davey library needed in order to use voice')` without `davey`, and `RuntimeError('PyNaCl library needed in order to use voice')` without PyNaCl. Since Discord requires DAVE from 2026-03-01, versions before 2.7 cannot join calls (as of 2026-12).

Intents: `Intents.voice_states` (included in `Intents.default()`). `VoiceChannel.connect()` documents that it requires it; without it the connection never completes and `member.voice` is `None`.

## 2. Connecting

```python
vc = await channel.connect(timeout=30.0, reconnect=True, self_deaf=False, self_mute=False)
```

- `connect` is on any `abc.Connectable` (`VoiceChannel`, `StageChannel`). Defaults: `timeout=30.0`, `reconnect=True`, `self_deaf=False`, `self_mute=False`, `cls=VoiceClient` (a `VoiceProtocol` subclass for custom clients).
- Raises `asyncio.TimeoutError` (it disconnects for you first), `ClientException('Already connected to a voice channel.')`, or `opus.OpusNotLoaded`.
- One voice client per guild: `guild.voice_client` (also `ctx.voice_client` in `commands`). To switch channels use `await vc.move_to(channel)`; to leave, use `await vc.disconnect()` (which also cleans up the player; `move_to(None)` disconnects too).
- `Guild.change_voice_state(channel=..., self_mute=..., self_deaf=...)` sends the raw Gateway opcode 4 without creating a `VoiceClient` (for example to leave a channel the library lost track of).
- Check permissions first (R11): `channel.permissions_for(guild.me)` → `.connect`, `.speak`, `.view_channel`.
- In slash commands, `await interaction.response.defer()` before connecting: the handshake can exceed 3 s.

## 3. Playing audio

`vc.play(source, *, after=None, application='audio', bitrate=128, fec=True, expected_packet_loss=0.15, bandwidth='full', signal_type='auto')`. The encoder keyword arguments (2.4+) apply only to PCM sources. Also `vc.pause()`, `vc.resume()`, `vc.stop()`, `vc.is_playing()`, `vc.is_paused()`, and the `vc.source` property (settable, to swap sources).

Sources (`discord.AudioSource` subclasses):

| Class | Input | Notes |
|---|---|---|
| `FFmpegPCMAudio(source, *, executable='ffmpeg', pipe=False, stderr=None, before_options=None, options=None)` | Anything FFmpeg reads | FFmpeg decodes to PCM, discord.py encodes Opus (needs libopus). Use `options='-vn'` to drop video |
| `FFmpegOpusAudio(source, *, bitrate=None, codec=None, executable='ffmpeg', ...)` | Anything FFmpeg reads | FFmpeg outputs Opus. `codec='copy'` (or what `from_probe` picks for Opus input) skips re-encoding |
| `await FFmpegOpusAudio.from_probe(source, method=None, **kwargs)` | | Probes codec and bitrate with ffprobe first; best default for files that may already be Opus |
| `PCMVolumeTransformer(original, volume=1.0)` | Wraps a PCM source | `source.volume = 0.5`. Raises `ClientException('AudioSource must not be Opus encoded.')` on Opus sources |
| `PCMAudio(stream)` | Raw 16-bit 48 kHz stereo PCM | |

The `after(error)` callback runs **in the audio player thread**. Never `await` there; schedule work with `client.loop.call_soon_threadsafe(...)` or `asyncio.run_coroutine_threadsafe(coro, client.loop)`. Use it to start the next queued track.

`FFmpegPCMAudio` and `FFmpegOpusAudio` raise `ClientException('ffmpeg was not found.')` at construction when the executable is missing.

For network streams, `before_options='-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5'` is an FFmpeg option (not a discord.py one) often used to survive dropped HTTP connections; confirm it in FFmpeg's docs for your build. Never pass user-supplied paths or URLs to FFmpeg without an allowlist. The repository's `examples/basic_voice.py` uses `youtube_dl`; streaming from video sites is outside Discord's docs, often against those sites' terms, and breaks often.

Latency: `vc.latency` (last heartbeat round trip, seconds) and `vc.average_latency`.

## 4. Reconnects and close codes

With `reconnect=True` the connection state machine in `voice_state.py` handles voice WebSocket closes:

| Close | discord.py behavior |
|---|---|
| 1000 | Normal disconnect |
| 4014, 4022 | If Discord already disconnected the bot, disconnect cleanly; otherwise assume a move and try a "potential reconnect", disconnecting if it fails |
| 4015 | Resume the session |
| 4021 | Rate limited: disconnect, no retry |
| others | Reconnect with exponential backoff (or raise if `reconnect=False`) |

When the bot is kicked from voice, `guild.voice_client` becomes `None`. Listen to `on_voice_state_update(member, before, after)` where `member.id == client.user.id` to clean up queues.

## 5. Receiving audio

discord.py 2.x has **no audio receive API** (no listen/sink methods in `voice_client.py`). Third-party extensions exist; check that they support DAVE before recommending one, and treat recording as policy-sensitive (see SKILL.md).

## 6. Debugging

Enable logging at DEBUG for `discord.voice_state` and `discord.gateway` to see the handshake, DAVE transitions and close codes.

| Symptom | Cause | Fix |
|---|---|---|
| `RuntimeError: davey library needed in order to use voice` | Installed `discord.py` without the extra | `pip install -U "discord.py[voice]"` in the same venv |
| `RuntimeError: PyNaCl library needed in order to use voice` | Same | Same |
| `ClientException: ffmpeg was not found.` | FFmpeg not on the bot process's PATH | Install it; restart the terminal or service; or pass `executable=` |
| `OpusNotLoaded` or silence with PCM sources on Linux/macOS | libopus missing | Install the system opus package or call `discord.opus.load_opus()`; or use `FFmpegOpusAudio` |
| `asyncio.TimeoutError` from `connect()` | Missing `voice_states` intent, full channel, UDP blocked, or no `Connect` | Check intent, permissions, firewall |
| `ClientException: Already connected to a voice channel.` | Calling `connect()` twice in a guild | Use `guild.voice_client.move_to()` |
| Player stops right away, `after` gets an error | FFmpeg cannot open the input | Log `error` in `after`; test the input with the ffmpeg CLI |
| Audio stutters, "heartbeat blocked" warnings | Blocking code on the event loop | Move CPU or blocking I/O to `asyncio.to_thread` |
