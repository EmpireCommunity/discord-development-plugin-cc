> Verified: 2026-12-06 against discord.js@14.28.1, discord.py@2.8.0a (commit 65232c3) and `scripts/inventory.mjs` (data-store detection list). Package names below are **not** verified against npm or PyPI: check each one (existence, maintenance, latest major, license) before adding it.

# Data and dependencies

The rule: **same database, same schema, same serialization; only the driver changes.** A format change (ids from strings to integers, JSON to columns, a new ORM's migrations) is a separate project after cutover, so rollback stays a simple restart.

Contents: 1 Driver mapping · 2 Schema ownership · 3 Serialization traps · 4 Other dependencies · 5 Checklist

## 1. Driver mapping

The inventory lists the detected stores in `dependencies.dataStores`. Pick the async driver on the Python side (sync drivers block the event loop, R10).

| npm (discord.js) | PyPI (discord.py) | Notes |
|---|---|---|
| `better-sqlite3`, `sqlite3`, `@libsql/client` (local file) | `aiosqlite`; stdlib `sqlite3` only inside `asyncio.to_thread` | Same file, same tables. `@libsql/client` against a remote libSQL server needs that vendor's Python client: verify one exists |
| `pg`, `postgres` | `asyncpg` (or `psycopg` 3 in async mode) | Placeholder syntax and row types differ per driver: read each driver's docs |
| `mysql2`, `mysql` | `aiomysql` (or another async MySQL driver) | |
| `mongodb`, `mongoose` | `motor`, or the async API of `pymongo` | Check the current recommendation on PyPI; mongoose adds `__v` and may add `createdAt`/`updatedAt`: keep writing them if the old code reads them |
| `redis`, `ioredis` | `redis` (`redis.asyncio`) | redis-py returns bytes unless created with `decode_responses=True` |
| `@prisma/client` / `prisma` | No official Python client: use SQLAlchemy (async) or a plain driver against the same tables | Do not let a Python tool generate migrations |
| `drizzle-orm`, `sequelize`, `typeorm`, `knex` | `sqlalchemy` (async engine) or a plain driver; `tortoise-orm`, `peewee` exist too | Map tables by hand to the existing schema |
| `keyv`, `quick.db`, `lowdb` | **No 1:1.** Read the underlying storage (SQLite table, JSON file, Redis keys) directly with the matching driver and reproduce the key/value encoding exactly | These wrap values in their own format: inspect real rows first |

Python → JS: read the table right to left (`aiosqlite` → `better-sqlite3`, `asyncpg` → `pg`, `motor`/`pymongo` → `mongodb` rather than `mongoose` to avoid a schema layer that changes documents, `redis.asyncio` → `ioredis` or `redis`, SQLAlchemy → a query builder or plain driver against the same tables).

## 2. Schema ownership

- One stack owns the schema until cutover: **the old one.** If the JS project used Prisma migrations, `sequelize.sync()` or TypeORM `synchronize`, or the Python one used Alembic or `metadata.create_all()`, do not port that step; the new bot connects to the existing tables and never creates or alters them.
- Record the schema in MIGRATION_PLAN.md (tables or collections, key columns, id column types) and check that the new code reads and writes every column the old code used.
- Run the new bot against a copy of the data before cutover (`parity-and-cutover.md` §6).

## 3. Serialization traps

| Topic | discord.js side | discord.py side | Rule |
|---|---|---|---|
| Snowflakes | strings | `int` | Keep the **stored** type. Convert at the boundary (`str(member.id)` when the column is text; `int(row["user_id"])` when an object is needed). In JS never pass an id through `Number`; a SQLite or BIGINT column read as a JS number loses precision (check the driver's bigint option) |
| Timestamps | `Date`, epoch ms numbers, ISO strings | aware `datetime`, epoch seconds | Keep the stored unit (ms vs s) and format; compare a real row |
| Booleans in SQLite | `1`/`0` | `1`/`0` (`bool` on read only if converted) | Keep integers |
| JSON columns or Redis values | `JSON.stringify` | `json.dumps` (spacing differs) | Readers are fine; anything that hashes, signs or compares the raw string must produce the exact same text |
| Enums and flags | strings or numbers from `discord-api-types` | `enum` members or ints | Store the same raw value (for example the integer channel type) |
| Locale and time zone | `Intl`, `toLocaleString` | `datetime`, `babel`/`zoneinfo` | User-visible dates must render the same way |
| Python pickles | n/a | `pickle` | If found, they are unreadable from JS: migrate that store first, in its own step |

## 4. Other dependencies

Map by feature, then confirm each package on its registry.

| Need | Typical npm | Typical PyPI |
|---|---|---|
| Env loading | `dotenv` or `node --env-file` | `python-dotenv` |
| HTTP calls | `fetch` (built in), `undici`, `axios` | `aiohttp` (already a discord.py dependency; reuse one `ClientSession` opened in `setup_hook`) |
| Scheduling | `node-cron`, `cron` | `discord.ext.tasks` (`tasks.loop`), or an async scheduler |
| Images | `sharp`, `@napi-rs/canvas` | `Pillow` (CPU work → `asyncio.to_thread`) |
| Logging | `pino`, `winston` | `logging` |
| Validation | `zod` | `pydantic` |
| Tests | `vitest`, `jest` | `pytest` + `pytest-asyncio` |
| Types/lint | `typescript`, `eslint` | `mypy` or `pyright`, `ruff` |
| Voice | `@discordjs/voice`, `@discordjs/opus`, `ffmpeg-static` | `discord.py[voice]` + FFmpeg on PATH |

The `/discord-dev:doctor` command checks the runtimes and tools the target stack needs (Node LTS, Python 3.10+, FFmpeg) before the build starts; installs always need the user's confirmation.

## 5. Checklist

- [ ] Every store from the inventory has a target driver, confirmed on its registry.
- [ ] Schema owner stays the old stack; the new code runs no migrations.
- [ ] Id, timestamp and JSON formats checked against real rows (or documents, or keys).
- [ ] Connection strings come from the same environment variable names.
- [ ] Tests run against a copy of the data.
