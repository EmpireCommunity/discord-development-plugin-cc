"""Print the application command payloads of a discord.py project as normalized JSON.

It builds the bot, loads its extensions and asks the CommandTree for the payload that
``tree.sync()`` would send. Discord login and REST are blocked and the token is blanked.
Project code still runs (cog_load, setup_hook): point database env vars at a throwaway store.

    python dump_commands.py bot:MyBot --ext cogs.general --ext cogs.views --out commands.py.json
    python dump_commands.py bot:MyBot --setup-hook --out commands.py.json
    python dump_commands.py bot:bot --ext cogs.general --translator i18n:MyTranslator --out commands.py.json
    python dump_commands.py app:tree --guild 123456789012345678 --out guild-commands.py.json

TARGET is ``module:attribute``: a Bot/Client instance with a ``tree``, a CommandTree, a Bot
subclass (called with no arguments) or a function returning one of those (sync or async).
``--setup-hook`` runs the bot's own setup_hook(); use ``--ext`` instead when setup_hook does I/O
or syncs. ``--translator`` installs the translator that setup_hook would normally set.
Run it from the project root, in the project's virtual environment.

Compare with the discord.js dump (examples/js/dump-commands.ts), which normalizes the same way:
    git diff --no-index --exit-code commands.js.json commands.py.json
"""

from __future__ import annotations

import argparse
import asyncio
import importlib
import inspect
import json
import os
import sys
from typing import Any, NoReturn

import discord
from discord import app_commands
from discord.ext import commands
from discord.http import HTTPClient

SORTED_NUMBER_ARRAYS = ("contexts", "integration_types", "channel_types")


# ---------- safety: no Discord login or REST from project code ----------
def _blocked(*_args: Any, **_kwargs: Any) -> NoReturn:
    raise RuntimeError("dump_commands: Discord login and REST are blocked while dumping")


async def _blocked_async(*args: Any, **kwargs: Any) -> NoReturn:
    _blocked(*args, **kwargs)


def block_network() -> None:
    # An empty value (not a deleted one) also stops python-dotenv from loading the real token back.
    os.environ["DISCORD_TOKEN"] = ""
    discord.Client.login = _blocked_async  # type: ignore[method-assign]
    discord.Client.connect = _blocked_async  # type: ignore[method-assign]
    HTTPClient.request = _blocked_async  # type: ignore[method-assign]


# ---------- normalization (keep identical to dump-commands.ts) ----------
def clean(value: Any) -> Any:
    """Drop None and empty lists/dicts, recursively; turn integral floats into ints."""
    if isinstance(value, dict):
        out = {key: clean(child) for key, child in value.items()}
        out = {key: child for key, child in out.items() if child is not None}
        return out or None
    if isinstance(value, list):
        items = [item for item in (clean(child) for child in value) if item is not None]
        return items or None
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def strip_defaults(node: dict[str, Any], top_level: bool) -> dict[str, Any]:
    """Remove values equal to the API default and sort unordered number arrays."""
    out = dict(node)
    if top_level:
        out.setdefault("type", 1)
        if out.get("nsfw") is False:
            del out["nsfw"]
        if out.get("default_permission") is True:
            del out["default_permission"]
        # dm_permission is deprecated; contexts wins when present.
        if "contexts" in out or out.get("dm_permission") is True:
            out.pop("dm_permission", None)
        if isinstance(out.get("default_member_permissions"), int):
            out["default_member_permissions"] = str(out["default_member_permissions"])
    else:
        if out.get("required") is False:
            del out["required"]
        if out.get("autocomplete") is False:
            del out["autocomplete"]
    for key in SORTED_NUMBER_ARRAYS:
        if isinstance(out.get(key), list):
            out[key] = sorted(out[key])
    if isinstance(out.get("options"), list):
        out["options"] = [strip_defaults(o, False) if isinstance(o, dict) else o for o in out["options"]]
    return out


# ---------- loading ----------
def load_attribute(spec: str) -> Any:
    module_name, _, attribute = spec.partition(":")
    return getattr(importlib.import_module(module_name), attribute or "bot")


async def resolve_target(spec: str) -> Any:
    target = load_attribute(spec)
    if inspect.isclass(target) or (callable(target) and not isinstance(target, (discord.Client, app_commands.CommandTree))):
        target = target()
    if inspect.isawaitable(target):
        target = await target
    return target


async def collect(args: argparse.Namespace) -> list[dict[str, Any]]:
    target = await resolve_target(args.target)
    client = target.client if isinstance(target, app_commands.CommandTree) else target
    if not isinstance(client, discord.Client):
        raise SystemExit(f"{args.target} is not a discord.Client, Bot or CommandTree")

    # "async with" prepares the loop objects without connecting; leaving it unloads the cogs.
    async with client:
        if args.setup_hook:
            await client.setup_hook()
        for name in args.ext:
            if not isinstance(client, commands.Bot):
                raise SystemExit("--ext needs a commands.Bot")
            await client.load_extension(name)

        if isinstance(target, app_commands.CommandTree):
            tree = target
        else:
            tree = getattr(client, "tree", None)
            if not isinstance(tree, app_commands.CommandTree):
                raise SystemExit(f"{args.target} has no .tree; pass the CommandTree instead (for example app:tree)")
        if args.translator:
            translator = load_attribute(args.translator)
            await tree.set_translator(translator() if inspect.isclass(translator) else translator)

        guild = discord.Object(id=args.guild) if args.guild else None
        translator = tree.translator
        payloads = []
        for command in tree.get_commands(guild=guild):
            # Mirrors CommandTree.sync(): localized payload when a translator is set.
            if translator is not None:
                payloads.append(await command.get_translated_payload(tree, translator))
            else:
                payloads.append(command.to_dict(tree))
    return payloads


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("target", help="module:attribute, for example bot:MyBot")
    parser.add_argument("--ext", action="append", default=[], help="extension to load (repeatable)")
    parser.add_argument("--setup-hook", action="store_true", help="run the bot's setup_hook()")
    parser.add_argument("--translator", help="module:attribute of an app_commands.Translator to install")
    parser.add_argument("--guild", type=int, help="dump this guild's commands instead of the global ones")
    parser.add_argument("--out", help="write UTF-8 JSON to this file instead of stdout")
    args = parser.parse_args()

    block_network()
    sys.path.insert(0, os.getcwd())

    normalized = [strip_defaults(clean(p) or {}, True) for p in asyncio.run(collect(args))]
    normalized.sort(key=lambda c: (c["type"], c["name"]))
    names = [(c["type"], c["name"]) for c in normalized]
    if len(names) != len(set(names)):
        raise SystemExit("Duplicate command names in the dump")

    # UTF-8 and LF on every OS, so the file is byte-comparable with the Node dump.
    text = json.dumps(normalized, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    else:
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")  # type: ignore[union-attr]
        sys.stdout.write(text)
    print(f"dump_commands: {len(normalized)} command(s)", file=sys.stderr)


if __name__ == "__main__":
    main()
