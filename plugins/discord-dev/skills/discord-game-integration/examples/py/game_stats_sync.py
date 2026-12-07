"""Game Stats Widget sync from a game backend (Python 3.10+, aiohttp).

Run it after a player links Discord and when a session ends. Backend only.

.env.example
    DISCORD_TOKEN=
    DISCORD_APPLICATION_ID=

Docs:
    https://docs.discord.com/developers/resources/application-identity-profile
    https://docs.discord.com/developers/social-layer/game-stats-widgets/sending-game-data
    https://docs.discord.com/developers/social-layer/game-stats-widgets/best-practices
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from typing import Any
from urllib.parse import quote

import aiohttp

API = "https://discord.com/api/v10"
MAX_DATA_BYTES = 10_000  # docs: serialized `data` must stay under 10 KB (conservative check)


class GameStatsError(Exception):
    def __init__(self, status: int, body: Any) -> None:
        self.status = status
        self.body = body
        super().__init__(f"Discord API {status}: {body}")


def _config() -> tuple[str, str]:
    token = os.environ.get("DISCORD_TOKEN")
    app_id = os.environ.get("DISCORD_APPLICATION_ID")
    if not token or not app_id:
        raise RuntimeError("Set DISCORD_TOKEN and DISCORD_APPLICATION_ID")
    return token, app_id


def _profile_url(app_id: str, user_id: str, game_account_id: str) -> str:
    return f"{API}/applications/{app_id}/users/{user_id}/identities/{quote(game_account_id, safe='')}/profile"


async def sync_player_stats(
    session: aiohttp.ClientSession,
    discord_user_id: str,
    game_account_id: str,
    data: dict[str, Any],
    username: str | None = None,
    *,
    max_attempts: int = 3,
) -> None:
    """Write the full stats object. `data` replaces everything stored before.

    `game_account_id` must be a stable account-level ID from your own system.
    Discord returns 201 on the first write and 204 afterwards.
    """
    if len(json.dumps(data).encode()) > MAX_DATA_BYTES:
        raise ValueError("Serialized data must stay under 10 KB")
    token, app_id = _config()
    body: dict[str, Any] = {"data": data}
    if username is not None:
        body["username"] = username

    for _ in range(max_attempts):
        async with session.patch(
            _profile_url(app_id, discord_user_id, game_account_id),
            json=body,
            headers={"Authorization": f"Bot {token}"},
        ) as resp:
            if resp.status in (200, 201, 204):
                return
            payload = await resp.json(content_type=None) if resp.content_length != 0 else None
            if resp.status == 429 and isinstance(payload, dict):
                await asyncio.sleep(float(payload.get("retry_after", 1)))
                continue
            # 400 "Application identity ... already exists for another user" or
            # "Provider user ID ... does not match": verify ownership, then follow the
            # cleanup steps in references/game-stats-widgets.md. 403: "application not
            # authorized for game stats" (finish the claim, terms and widget setup).
            raise GameStatsError(resp.status, payload)
    raise GameStatsError(429, "rate limited after retries")


async def main() -> None:
    # Usage: python game_stats_sync.py <discord_user_id> <game_account_id>
    # `data` replaces everything stored: send every field the widget uses.
    discord_user_id, game_account_id = sys.argv[1], sys.argv[2]
    stats = {
        "primary": {
            "season": "Season 3",
            "rank_name": "Gold",
            "rank_image": {"url": "https://cdn.example.com/ranks/gold.png"},
            "total_wins": 120,
            "playtime_hours": 69.5,
        },
        "dynamic": [{"type": 2, "name": "dungeons_cleared", "value": 42}],
    }
    async with aiohttp.ClientSession() as session:
        await sync_player_stats(session, discord_user_id, game_account_id, stats, username="PlayerOne")


if __name__ == "__main__":
    asyncio.run(main())
