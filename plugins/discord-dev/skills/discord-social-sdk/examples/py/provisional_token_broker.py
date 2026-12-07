"""Backend helpers for a Discord Social SDK game (Python 3.10+, aiohttp).

The game client never sees the bot token or client secret: it calls YOUR backend,
which calls Discord and returns only user access tokens.

.env.example
    DISCORD_APPLICATION_ID=
    DISCORD_CLIENT_SECRET=
    DISCORD_TOKEN=

Docs:
    https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/bot-token-endpoint
    https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/merging-accounts
    https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/unmerging-accounts
    https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord
"""

from __future__ import annotations

import os
from typing import Any

import aiohttp

API = "https://discord.com/api/v10"


def _env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"Missing environment variable {name}")
    return value


class DiscordApiError(Exception):
    def __init__(self, status: int, body: Any) -> None:
        self.status = status
        self.body = body
        self.code = body.get("code", body.get("error")) if isinstance(body, dict) else None
        super().__init__(f"Discord API {status} (code {self.code})")


async def _check(resp: aiohttp.ClientResponse) -> Any:
    try:
        body = await resp.json(content_type=None)
    except (aiohttp.ContentTypeError, ValueError):
        body = None
    if resp.status >= 400:
        raise DiscordApiError(resp.status, body)
    return body


def _bot_headers() -> dict[str, str]:
    return {"Authorization": f"Bot {_env('DISCORD_TOKEN')}"}


def _basic_auth() -> aiohttp.BasicAuth:
    return aiohttp.BasicAuth(_env("DISCORD_APPLICATION_ID"), _env("DISCORD_CLIENT_SECRET"))


async def get_provisional_token(
    session: aiohttp.ClientSession, external_user_id: str, preferred_global_name: str | None = None
) -> dict[str, Any]:
    """Create or fetch the provisional account for a game account (Bot Token Endpoint)."""
    payload: dict[str, str] = {"external_user_id": external_user_id}
    if preferred_global_name:
        payload["preferred_global_name"] = preferred_global_name
    async with session.post(f"{API}/partner-sdk/token/bot", json=payload, headers=_bot_headers()) as resp:
        return await _check(resp)


def needs_oauth2(err: Exception) -> bool:
    """Error 530010: the identity is merged into a full Discord account, so use OAuth2."""
    return isinstance(err, DiscordApiError) and err.code == 530010


async def exchange_code(
    session: aiohttp.ClientSession,
    code: str,
    redirect_uri: str,
    code_verifier: str,
    merge_provisional_token: str | None = None,
) -> dict[str, Any]:
    """Exchange the code from Client::Authorize, optionally merging a bot-issued provisional account."""
    data = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "code_verifier": code_verifier,
    }
    if merge_provisional_token:
        data["external_auth_type"] = "DISCORD_BOT_ISSUED_ACCESS_TOKEN"
        data["external_auth_token"] = merge_provisional_token
    async with session.post(f"{API}/oauth2/token", data=data, auth=_basic_auth()) as resp:
        return await _check(resp)


async def refresh_token(session: aiohttp.ClientSession, refresh: str) -> dict[str, Any]:
    """Refresh a full Discord account token. A 400 invalid_grant means the authorization is gone."""
    data = {"grant_type": "refresh_token", "refresh_token": refresh}
    async with session.post(f"{API}/oauth2/token", data=data, auth=_basic_auth()) as resp:
        return await _check(resp)


async def revoke_token(session: aiohttp.ClientSession, token: str, hint: str = "refresh_token") -> None:
    """Revoke on unlink. Revoking one token invalidates all of the app's tokens for that user."""
    data = {"token": token, "token_type_hint": hint}
    async with session.post(f"{API}/oauth2/token/revoke", data=data, auth=_basic_auth()) as resp:
        await _check(resp)


async def unmerge_bot_identity(session: aiohttp.ClientSession, external_user_id: str) -> None:
    """Unmerge a bot-issued identity back into a new provisional account (new user ID)."""
    async with session.post(
        f"{API}/partner-sdk/provisional-accounts/unmerge/bot",
        json={"external_user_id": external_user_id},
        headers=_bot_headers(),
    ) as resp:
        await _check(resp)


async def token_for_player(
    session: aiohttp.ClientSession, game_account_id: str, display_name: str, stored_refresh: str | None = None
) -> tuple[str, dict[str, Any] | None]:
    """Typical launch flow for a player signed in with the game's own account system."""
    if stored_refresh:
        try:
            # Persist the returned access_token and refresh_token, replacing the stored ones.
            return "linked", await refresh_token(session, stored_refresh)
        except DiscordApiError as err:
            if err.status != 400 or err.code != "invalid_grant":
                raise
            # invalid_grant: drop stored Discord tokens and fall through to the provisional flow.
    try:
        return "provisional", await get_provisional_token(session, game_account_id, display_name)
    except DiscordApiError as err:
        if needs_oauth2(err):
            return "needs-oauth2", None
        raise
