# Tests for reminders.py with pytest and pytest-asyncio (check the pytest-asyncio version you
# install; this file uses only @pytest.mark.asyncio). No token, no network, no Gateway.
#
#   pip install pytest pytest-asyncio
#   pytest -q                       # from this folder
#   UPDATE_SNAPSHOTS=1 pytest -q    # after an intended command change

from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
from typing import Any, cast

import discord
import pytest
from discord.ext import commands

from reminders import MAX_DELAY, Reminders, parse_duration

NOW = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)


# ---------- 1. pure logic ----------
def test_parse_duration_accepts_units() -> None:
    assert parse_duration("10m") == dt.timedelta(minutes=10)
    assert parse_duration(" 2H ") == dt.timedelta(hours=2)
    assert parse_duration("30d") == MAX_DELAY


@pytest.mark.parametrize("bad", ["", "soon", "0m", "31d", "10", "-5m", "1w"])
def test_parse_duration_rejects(bad: str) -> None:
    assert parse_duration(bad) is None


# ---------- 2. a small fake with the same attribute names discord.py uses ----------
class FakeResponse:
    """Stands in for discord.InteractionResponse: records calls, enforces one initial response."""

    def __init__(self, parent: FakeInteraction) -> None:
        self._parent = parent
        self._done = False

    def is_done(self) -> bool:
        return self._done

    def _mark_done(self) -> None:
        if self._done:  # same exception discord.py raises on a second response
            raise discord.InteractionResponded(cast(discord.Interaction, self._parent))
        self._done = True

    async def send_message(self, content: str | None = None, **kwargs: Any) -> None:
        self._mark_done()
        self._parent.calls.append(("send_message", {"content": content, **kwargs}))

    async def defer(self, **kwargs: Any) -> None:
        self._mark_done()
        self._parent.calls.append(("defer", kwargs))


class FakeInteraction:
    """Only what the callback touches: user.id, response, edit_original_response."""

    def __init__(self, user_id: int = 100000000000000001) -> None:
        self.user = discord.Object(id=user_id)
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.response = FakeResponse(self)

    async def edit_original_response(self, **kwargs: Any) -> None:
        # Editing before any response is a bug (Discord would reject it); fail loudly.
        assert self.response.is_done(), "edit_original_response before any response"
        self.calls.append(("edit_original_response", kwargs))


class FakeStore:
    def __init__(self, fail: bool = False, interaction: FakeInteraction | None = None) -> None:
        self.saved: list[dict[str, Any]] = []
        self.fail = fail
        self.interaction = interaction

    async def save(self, *, user_id: int, due_at: dt.datetime, text: str) -> str:
        if self.interaction is not None:
            # The 3 s path: slow I/O may only start after the interaction is acknowledged.
            assert self.interaction.response.is_done(), "defer before the store call"
        if self.fail:
            raise RuntimeError("db down")
        self.saved.append({"user_id": user_id, "due_at": due_at, "text": text})
        return "42"


async def run_remind(cog: Reminders, fake: FakeInteraction, **params: str) -> None:
    # Command.callback is the undecorated function; pass the cog as `self` for Cog commands.
    await cog.remind.callback(cog, cast(discord.Interaction, fake), **params)


@pytest.mark.asyncio
async def test_invalid_duration_replies_ephemeral_without_defer() -> None:
    store = FakeStore()
    fake = FakeInteraction()
    await run_remind(Reminders(store, now=lambda: NOW), fake, when="soon", text="stretch")

    assert [name for name, _ in fake.calls] == ["send_message"]
    assert fake.calls[0][1]["ephemeral"] is True
    assert store.saved == []


@pytest.mark.asyncio
async def test_valid_input_defers_then_edits() -> None:
    fake = FakeInteraction()
    store = FakeStore(interaction=fake)
    await run_remind(Reminders(store, now=lambda: NOW), fake, when="10m", text="stretch")

    assert [name for name, _ in fake.calls] == ["defer", "edit_original_response"]
    assert fake.calls[0][1] == {"ephemeral": True}
    assert store.saved == [{"user_id": fake.user.id, "due_at": NOW + dt.timedelta(minutes=10), "text": "stretch"}]
    assert fake.calls[1][1]["content"].startswith("Reminder #42 set for <t:")


@pytest.mark.asyncio
async def test_echoed_text_never_pings() -> None:
    fake = FakeInteraction()
    await run_remind(Reminders(FakeStore(), now=lambda: NOW), fake, when="1h", text="@everyone meeting")

    mentions: discord.AllowedMentions = fake.calls[-1][1]["allowed_mentions"]
    assert mentions.to_dict() == discord.AllowedMentions.none().to_dict()


@pytest.mark.asyncio
async def test_store_failure_still_answers() -> None:
    fake = FakeInteraction()
    await run_remind(Reminders(FakeStore(fail=True), now=lambda: NOW), fake, when="1d", text="renew domain")

    assert [name for name, _ in fake.calls] == ["defer", "edit_original_response"]
    assert "Could not save" in fake.calls[1][1]["content"]


# ---------- 3. command payload snapshot ----------
SNAPSHOT = Path(__file__).parent / "__snapshots__" / "commands.json"


@pytest.mark.asyncio
async def test_command_payloads_match_snapshot() -> None:
    # No login: add_cog only registers the commands on bot.tree. to_dict() builds the same
    # payload tree.sync() would send (without translations).
    bot = commands.Bot(command_prefix=commands.when_mentioned, intents=discord.Intents.none())
    await bot.add_cog(Reminders(FakeStore()))
    payload = sorted((c.to_dict(bot.tree) for c in bot.tree.get_commands()), key=lambda c: (c["type"], c["name"]))
    actual = json.dumps(payload, indent=2, sort_keys=True) + "\n"

    # In CI a missing snapshot is a failure, otherwise the gate would never fire.
    if not SNAPSHOT.exists() and os.environ.get("CI"):
        pytest.fail("No committed snapshot: run locally and commit it.")
    if os.environ.get("UPDATE_SNAPSHOTS") == "1" or not SNAPSHOT.exists():
        SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
        SNAPSHOT.write_text(actual, encoding="utf-8", newline="\n")
        pytest.skip("snapshot written: review and commit __snapshots__/commands.json")

    expected = SNAPSHOT.read_text(encoding="utf-8")
    assert actual == expected, "Command payloads changed. Review, then rerun with UPDATE_SNAPSHOTS=1."
