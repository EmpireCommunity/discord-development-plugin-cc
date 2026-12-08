"""Environment loading and validation, shared by ``python -m bot`` and ``python -m bot.sync``.

Secrets never live in code or in the repository (rule R1): they come from the environment or from a
file named by ``<NAME>_FILE``. IDs are read from the environment too, never literals (R16).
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
        raise SystemExit(f"{name} is not set. Copy .env.example to .env and fill it in, or set {name}_FILE.")
    return value


def require_secret(name: str) -> str:
    """Read a secret from the file named by ``<NAME>_FILE``, or else from the ``<NAME>`` variable.

    The file form suits secret stores that mount files instead of setting variables: Docker and
    Compose secrets (/run/secrets/<name>), Kubernetes secret volumes, or systemd credentials
    (LoadCredential=, then <NAME>_FILE=%d/<name> in the unit). It keeps the token out of the process
    environment, which child processes inherit and crash reports often include.
    """
    file = os.environ.get(f"{name}_FILE", "").strip()
    if not file:
        return require_env(name)
    if os.environ.get(name, "").strip():
        raise SystemExit(f"Set either {name} or {name}_FILE, not both.")
    try:
        value = Path(file).read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise SystemExit(f"{name}_FILE: cannot read {file} ({exc.strerror}).") from None
    if not value:
        raise SystemExit(f"{name}_FILE: {file} is empty.")
    return value


def optional_int_env(name: str) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return None
    if not raw.isdigit():
        raise SystemExit(f"{name} must be a numeric ID, got {raw!r}.")
    return int(raw)
