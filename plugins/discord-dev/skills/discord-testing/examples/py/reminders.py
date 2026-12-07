# A /remind slash command written to be testable without a Gateway connection (discord.py 2.x, Python 3.10+).
# - Pure logic (parse_duration) is a plain function with plain unit tests.
# - The store is injected through the Cog constructor, so tests never touch a real database.
# - The callback uses only interaction.user.id, interaction.response.send_message/defer and
#   interaction.edit_original_response, which is exactly what the fake in test_reminders.py provides.
#
# Load in a real bot with: await bot.add_cog(Reminders(store=MyStore(...)))

from __future__ import annotations

import datetime as dt
import logging
import re
from typing import Callable, Protocol

import discord
from discord import app_commands
from discord.ext import commands

log = logging.getLogger(__name__)

_UNIT = {"m": 60, "h": 3600, "d": 86400}
MAX_DELAY = dt.timedelta(days=30)
_DURATION = re.compile(r"^(\d{1,4})([mhd])$")


def parse_duration(raw: str) -> dt.timedelta | None:
    """'10m' | '2h' | '1d' -> timedelta, or None when invalid or out of range."""
    match = _DURATION.match(raw.strip().lower())
    if match is None:
        return None
    delay = dt.timedelta(seconds=int(match[1]) * _UNIT[match[2]])
    return delay if dt.timedelta(0) < delay <= MAX_DELAY else None


class ReminderStore(Protocol):
    async def save(self, *, user_id: int, due_at: dt.datetime, text: str) -> str: ...


def _utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


class Reminders(commands.Cog):
    def __init__(self, store: ReminderStore, now: Callable[[], dt.datetime] = _utcnow) -> None:
        self.store = store
        self.now = now

    @app_commands.command(name="remind", description="Set a reminder")
    @app_commands.describe(when="When, e.g. 10m, 2h, 1d", text="What to remind you about")
    async def remind(
        self,
        interaction: discord.Interaction,
        when: app_commands.Range[str, 1, 10],
        text: app_commands.Range[str, 1, 200],
    ) -> None:
        delay = parse_duration(when)
        if delay is None:
            # Validation is fast: answer directly.
            await interaction.response.send_message(
                "Use a duration like `10m`, `2h` or `1d` (max 30d).", ephemeral=True
            )
            return

        # Storage is I/O and may be slow: acknowledge first to stay inside the 3 s window (R5).
        await interaction.response.defer(ephemeral=True)
        due_at = self.now() + delay
        try:
            reminder_id = await self.store.save(user_id=interaction.user.id, due_at=due_at, text=text)
        except Exception:
            log.exception("remind: store failed")
            await interaction.edit_original_response(
                content="Could not save the reminder. Try again later.",
                allowed_mentions=discord.AllowedMentions.none(),
            )
            return

        await interaction.edit_original_response(
            # User text is echoed back, so never let it ping anyone (R8).
            content=f"Reminder #{reminder_id} set for {discord.utils.format_dt(due_at, 'R')}: {text}",
            allowed_mentions=discord.AllowedMentions.none(),
        )
