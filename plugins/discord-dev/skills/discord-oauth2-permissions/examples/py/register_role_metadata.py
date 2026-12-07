# Register (replace) the app's Linked Roles metadata schema (Python 3.10+, standard library only).
# discord.py has no wrapper for this endpoint. Run once per schema change.
# Uses the BOT token; at most 5 records; keys are a-z, 0-9 and _ (1-50 chars).
# Writing a user's values happens later with THEIR Bearer token (PUT /users/@me/applications/{id}/role-connection).
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_APPLICATION_ID=

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

API = "https://discord.com/api/v10"

# ApplicationRoleConnectionMetadataType values (resources/application-role-connection-metadata).
INTEGER_GREATER_THAN_OR_EQUAL = 2
DATETIME_LESS_THAN_OR_EQUAL = 5
BOOLEAN_EQUAL = 7

RECORDS = [
    {"key": "level", "name": "Level", "description": "Minimum player level", "type": INTEGER_GREATER_THAN_OR_EQUAL},
    {"key": "verified", "name": "Verified player", "description": "Has a verified game account", "type": BOOLEAN_EQUAL},
    {
        "key": "joined_at",
        "name": "Playing since",
        "description": "Days since the account was created",
        "type": DATETIME_LESS_THAN_OR_EQUAL,
    },
]


def main() -> None:
    token = os.environ["DISCORD_TOKEN"]
    app_id = os.environ["DISCORD_APPLICATION_ID"]
    request = urllib.request.Request(
        f"{API}/applications/{app_id}/role-connections/metadata",
        data=json.dumps(RECORDS).encode(),
        method="PUT",  # replaces the whole list
        headers={
            "Authorization": f"Bot {token}",
            "Content-Type": "application/json",
            "User-Agent": "DiscordBot (https://example.com, 1.0)",  # R15: identify your bot
        },
    )
    try:
        with urllib.request.urlopen(request) as response:
            print("Registered metadata:", json.dumps(json.load(response), indent=2))
    except urllib.error.HTTPError as error:
        # The body explains validation errors (for example a bad key); it contains no secrets.
        raise SystemExit(f"HTTP {error.code}: {error.read().decode(errors='replace')}") from None


if __name__ == "__main__":
    main()
