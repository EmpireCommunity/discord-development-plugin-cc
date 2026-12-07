"""Handler tests and the command payload snapshot. No token, no network, no gateway.

    python -m pytest                              run everything
    UPDATE_SNAPSHOTS=1 python -m pytest           after an intended command change (PowerShell:
                                                  $env:UPDATE_SNAPSHOTS=1; python -m pytest)

Handlers are called through ``Command.callback`` with small fakes that enforce discord.py's
one-response rule (see the discord-testing skill). Checks and transformers do not run on that path.
"""

from __future__ import annotations

import json
import math
import os
import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import discord
import pytest

from bot.client import TemplateBot, send_error
from bot.cogs.counter import COUNTER_TEMPLATE, MAX_COUNT, Counter, CounterButton, counter_custom_id, parse_counter_id
from bot.cogs.general import General, format_ping
from bot.sync import command_payloads

OWNER = 100000000000000001
OTHER = 100000000000000002
APP_FILE = Path(__file__).resolve().parent.parent / "discord.app.json"


# ---------- fakes with the attribute names discord.py uses ----------
class FakeResponse:
    """Stands in for discord.InteractionResponse: records calls, allows one initial response."""

    def __init__(self, parent: FakeInteraction) -> None:
        self._parent = parent
        self.type: discord.InteractionResponseType | None = None

    def is_done(self) -> bool:
        return self.type is not None

    def _respond(self, kind: discord.InteractionResponseType) -> None:
        if self.type is not None:  # the exception discord.py raises on a second response
            raise discord.InteractionResponded(cast(discord.Interaction, self._parent))
        self.type = kind

    async def send_message(self, content: str | None = None, **kwargs: Any) -> None:
        self._respond(discord.InteractionResponseType.channel_message)
        self._parent.calls.append(("send_message", {"content": content, **kwargs}))

    async def defer(self, **kwargs: Any) -> None:
        self._respond(discord.InteractionResponseType.deferred_channel_message)
        self._parent.calls.append(("defer", kwargs))

    async def edit_message(self, **kwargs: Any) -> None:
        self._respond(discord.InteractionResponseType.message_update)
        self._parent.calls.append(("edit_message", kwargs))


class FakeFollowup:
    def __init__(self, parent: FakeInteraction) -> None:
        self._parent = parent

    async def send(self, content: str | None = None, **kwargs: Any) -> None:
        assert self._parent.response.is_done(), "follow-up before any response"
        self._parent.calls.append(("followup.send", {"content": content, **kwargs}))


class FakeInteraction:
    def __init__(self, user_id: int = OWNER) -> None:
        self.user = discord.Object(id=user_id)
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.response = FakeResponse(self)
        self.followup = FakeFollowup(self)

    async def edit_original_response(self, **kwargs: Any) -> None:
        assert self.response.is_done(), "edit_original_response before any response"
        self.calls.append(("edit_original_response", kwargs))


def as_interaction(fake: FakeInteraction) -> discord.Interaction:
    return cast(discord.Interaction, fake)


def only_call(fake: FakeInteraction) -> tuple[str, dict[str, Any]]:
    assert len(fake.calls) == 1, f"expected one response, got {[name for name, _ in fake.calls]}"
    return fake.calls[0]


def first_button(view: discord.ui.View) -> CounterButton:
    [item] = view.children
    assert isinstance(item, CounterButton)
    return item


# ---------- 1. pure logic ----------
def test_custom_id_round_trip_and_limit() -> None:
    assert parse_counter_id(counter_custom_id(OWNER, 7)) == (OWNER, 7)
    assert len(counter_custom_id(int("9" * 20), MAX_COUNT)) <= 100


@pytest.mark.parametrize(
    "custom_id",
    ["", "counter:v1", f"counter:v1:{OWNER}", f"counter:v1:{OWNER}:-1", f"counter:v1:{OWNER}:1234567",
     "counter:v1:123:1", f"counter:v2:{OWNER}:1", f"counter:v1:{OWNER}:1:x"],
)
def test_parse_rejects_malformed_ids(custom_id: str) -> None:
    assert parse_counter_id(custom_id) is None


def test_format_ping() -> None:
    assert format_ping(0.0424) == "Pong! Gateway heartbeat: 42 ms."
    assert format_ping(math.nan) == "Pong! Heartbeat not measured yet."


# ---------- 2. handlers ----------
@pytest.mark.asyncio
async def test_ping_replies_once_ephemeral() -> None:
    cog = General(cast(Any, SimpleNamespace(latency=0.042)))
    fake = FakeInteraction()
    await cog.ping.callback(cog, as_interaction(fake))  # type: ignore[arg-type]

    name, kwargs = only_call(fake)
    assert name == "send_message"
    assert kwargs["ephemeral"] is True
    assert kwargs["content"] == "Pong! Gateway heartbeat: 42 ms."


@pytest.mark.asyncio
async def test_counter_posts_public_button_owned_by_caller() -> None:
    cog = Counter(cast(Any, SimpleNamespace()))
    fake = FakeInteraction(OWNER)
    await cog.counter.callback(cog, as_interaction(fake))  # type: ignore[arg-type]

    name, kwargs = only_call(fake)
    assert name == "send_message"
    assert kwargs.get("ephemeral", False) is False
    assert first_button(kwargs["view"]).custom_id == counter_custom_id(OWNER, 0)


@pytest.mark.asyncio
async def test_button_is_rebuilt_from_custom_id() -> None:
    custom_id = counter_custom_id(OWNER, 4)
    match = COUNTER_TEMPLATE.fullmatch(custom_id)
    assert match is not None
    item = await CounterButton.from_custom_id(cast(Any, None), cast(Any, None), match)
    assert (item.owner_id, item.count) == (OWNER, 4)


@pytest.mark.asyncio
async def test_owner_click_increments() -> None:
    fake = FakeInteraction(OWNER)
    await CounterButton(OWNER, 4).callback(as_interaction(fake))

    name, kwargs = only_call(fake)
    assert name == "edit_message"
    button = first_button(kwargs["view"])
    assert button.custom_id == counter_custom_id(OWNER, 5)
    assert button.item.label == "Count: 5"


@pytest.mark.asyncio
async def test_other_user_gets_ephemeral_refusal() -> None:
    fake = FakeInteraction(OTHER)
    await CounterButton(OWNER, 4).callback(as_interaction(fake))

    name, kwargs = only_call(fake)
    assert name == "send_message"
    assert kwargs["ephemeral"] is True


@pytest.mark.asyncio
async def test_button_disabled_at_maximum() -> None:
    assert CounterButton(OWNER, MAX_COUNT).item.disabled is True


@pytest.mark.asyncio
async def test_send_error_before_any_response() -> None:
    fake = FakeInteraction()
    await send_error(as_interaction(fake), "boom")
    assert only_call(fake) == ("send_message", {"content": "boom", "ephemeral": True})


@pytest.mark.asyncio
async def test_send_error_after_defer_edits_loading_message() -> None:
    fake = FakeInteraction()
    await fake.response.defer(ephemeral=True)
    await send_error(as_interaction(fake), "boom")
    assert fake.calls[-1] == ("edit_original_response", {"content": "boom"})


@pytest.mark.asyncio
async def test_send_error_after_reply_uses_ephemeral_followup() -> None:
    fake = FakeInteraction()
    await fake.response.send_message("done")
    await send_error(as_interaction(fake), "boom")
    assert fake.calls[-1] == ("followup.send", {"content": "boom", "ephemeral": True})


# ---------- 3. command payload snapshot ----------
@pytest.mark.asyncio
async def test_command_payloads_match_discord_app_json() -> None:
    """The snapshot is commands.global in discord.app.json, which /discord-dev:sync reads."""
    async with TemplateBot() as bot:  # never logs in; setup_hook only loads the cogs
        actual = await command_payloads(bot)

    app = json.loads(APP_FILE.read_text(encoding="utf-8"))
    if os.environ.get("UPDATE_SNAPSHOTS") == "1":
        app.setdefault("commands", {})["global"] = actual
        APP_FILE.write_text(json.dumps(app, indent=2) + "\n", encoding="utf-8", newline="\n")
        return

    expected = sorted(app.get("commands", {}).get("global", []), key=lambda c: (c.get("type", 1), c["name"]))
    assert actual == expected, "Commands changed. Review, then rerun with UPDATE_SNAPSHOTS=1."

    # Invariants Discord enforces at registration (\w approximates the documented \p{L}\p{N} classes), and R18.
    name_rule = re.compile(r"^[-_ʼ\w]{1,32}$")
    for command in actual:
        assert name_rule.match(command["name"]) and command["name"] == command["name"].lower()
        assert command["integration_types"] and command["contexts"], command["name"]
    keys = [(c["type"], c["name"]) for c in actual]
    assert len(set(keys)) == len(keys), "duplicate command name within one type"
