"""Environment loading and validation, shared by ``python -m bot`` and ``python -m bot.sync``.

Secrets come only from the environment (rule R1); IDs are read from it too, never literals (R16).
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv


def load_env(path: str | Path = ".env") -> None:
    """Load ``.env`` from the working directory if it exists. Variables already set win."""
    load_dotenv(dotenv_path=Path(path), override=False)


def require_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is not set. Copy .env.example to .env and fill it in.")
    return value


def optional_int_env(name: str) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return None
    if not raw.isdigit():
        raise SystemExit(f"{name} must be a numeric ID, got {raw!r}.")
    return int(raw)
