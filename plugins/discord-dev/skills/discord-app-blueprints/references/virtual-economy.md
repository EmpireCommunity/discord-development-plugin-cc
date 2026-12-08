> Verified: 2026-12-07 against discord-api-docs@0a2391b; Discord Developer Policy (effective 2024-07-08, last updated 2024-06-06) and Monetization Policy (effective 2024-05-05, last updated 2024-03-01), both read on 2026-12-07.

# Blueprint: virtual economy with bets

Sources: Developer Policy https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy ("Monetization Requirements"; "Respect Our Platform Rules", rules 8-10; "Handle Data With Care", rule 18), Monetization Policy https://support.discord.com/hc/en-us/articles/10575066024983 ("Monetized Content Policy", items 11 and 15; "Eligibility Policies"), Monetization Terms https://support.discord.com/hc/en-us/articles/5330075836311. Paraphrased; these are policy texts, not legal advice, and they change: re-read them before launch. The leveling blueprint in `bots-community.md` covers XP; this file covers currency and anything won by chance.

## When to use

Coins, shops, daily rewards, transfers between members, and games where users stake currency: coin flip, dice, slots, roulette, blackjack, prediction pools, raffles, loot boxes, gacha.

## Policy first: decide which economy you are building

| Design | What applies (as of 2026-12) |
|---|---|
| **Free play money**: currency is only earned in the app, cannot be bought, sold, traded for anything outside the app or cashed out | Developer Policy rules: no illegal activity (rule 8 names illegal online gambling), age and rating duties (rule 9), Community Guidelines (rule 10). Casino-style games with play money are not banned by these texts, but a server or app aimed at minors and the law where users live still matter. |
| **Any monetization in the same app** (subscriptions, SKUs, premium perks), even if the paid part is not the casino | The Monetization Policy says you may not monetize content associated with facilitating gambling or gambling-adjacent activities, and names **simulated casinos and their games**. Keep casino-style games out of any monetized app, or do not monetize. Ask Discord before combining them. |
| **Currency or chances that can be bought** (sell coins, spins, loot boxes, "boosts" that raise odds) | The above, plus: paid features must go through Premium Apps where supported, at prices no higher than elsewhere (Developer Policy, "Monetization Requirements"); paid randomized items are regulated as gambling or loot boxes in several countries. Do not build without legal review. |
| **Real-money value**: cash-out, trading currency or items for money or crypto, prizes with monetary value, third-party marketplaces | Treat as real gambling: licensing in each jurisdiction, age verification, and the Monetization Policy's ban on facilitating financial asset transfers (item 15). Out of scope for a Discord app; do not build it. |

Rules that hold in every row:
- **Never let currency leave the app.** No user-to-user sales, no "trade for Nitro" (the Developer Policy forbids commercializing Discord's services, rule 18), no exchange with other bots' currencies.
- **No real-money gambling, and no promotion of gambling sites** through commands, embeds, rewards or links.
- **Age and ratings.** Discord is 13+, and the Developer Policy asks apps to be properly rated and appropriate for under-18 users unless marked age-restricted (rule 9-10). If the casino-style part stays, consider limiting it to age-restricted channels and describing it honestly in the App Directory listing.
- **Server-wide promotions** that award prizes by chance (raffles, giveaways) with anything of real value are sweepstakes in many places: check local rules, and never require a purchase to enter.

## App type and install

Guild install, usually a **Gateway bot** if earning comes from activity (messages, voice), otherwise an **HTTP-only app** (all earning through commands). Commands with `contexts [GUILD]`: an economy is per guild. Admin commands (grant, reset, configure odds) with `default_member_permissions` set to `MANAGE_GUILD`.

## Data model: a ledger, not a balance column

```
wallets(guild_id, user_id, balance BIGINT NOT NULL CHECK (balance >= 0), version INT)   PK(guild_id, user_id)
operations(idempotency_key TEXT PRIMARY KEY, kind, guild_id, user_id, created_at)  -- one row per user action
ledger(id BIGSERIAL, guild_id, user_id, delta BIGINT, reason TEXT,             -- append-only, never updated
       operation_key TEXT REFERENCES operations, created_at)                    -- several rows per operation
bets(id, guild_id, user_id, game, stake BIGINT CHECK (stake > 0), state,       -- 'open' | 'settled' | 'refunded'
     server_seed_hash, client_seed, nonce, outcome JSON, payout BIGINT, created_at, settled_at)
house(guild_id, balance BIGINT)                                                 -- optional: where losses go and wins come from
```

- Store amounts as **integers** (smallest unit), never floats.
- Every change is one SQL transaction: update the wallet with a conditional statement (`UPDATE wallets SET balance = balance - :stake WHERE … AND balance >= :stake`; zero rows means insufficient funds), insert the ledger row(s), insert or update the bet. The sum of a user's ledger always equals their balance: check it in a nightly job.
- `operations.idempotency_key` = the interaction ID (or the button click's interaction ID). Insert it first in the transaction (`INSERT … ON CONFLICT DO NOTHING`; zero rows inserted means the action already ran, so stop and answer with the stored result). A double click, or your own retry after a crash mid-way, then cannot pay twice, while one operation still writes as many ledger rows as it needs (debit and credit, or the two sides of a transfer).
- Transfers between members: one transaction with two ledger rows; reject self-transfers; cap amounts and rate per user to slow down alt-account farming.

## Bets: flow and fairness

```
/coinflip stake:100 ─▶ validate stake (int, >0, <= max, <= balance) ─▶ TX: debit stake, insert bet 'open'
                    ─▶ draw outcome with a CSPRNG ─▶ TX: credit payout, bet 'settled', ledger rows ─▶ reply
```

- **Randomness:** a cryptographically secure generator only (Node `crypto.randomInt`, Python `secrets.randbelow`), never `Math.random()` or `random`. Map to outcomes without modulo bias (`randomInt(min, max)` and `randbelow(n)` already avoid it).
- **Provably fair (optional, recommended once users care):** publish `sha256(server_seed)` before bets, combine it with a user-visible client seed and a nonce per bet (`HMAC-SHA256(server_seed, client_seed:nonce)`), reveal the server seed when it rotates, and offer a `/verify` command. Never reveal an unrotated seed.
- **House edge and odds** are configuration, shown to users (`/odds`). Hidden or changing odds are deceptive design.
- **Multi-step games** (blackjack, crash, pools): state in the `bets` row, buttons with `custom_id` `bj:v1:<betId>:<action>` (R12), re-check the clicker owns the bet on every click, and settle exactly once (`UPDATE bets SET state='settled' … WHERE id = ? AND state = 'open'`). Expire abandoned games with a job (O8) and refund or forfeit by a published rule.
- **Pools and predictions:** lock entries at a time stored in the DB, settle in one transaction, and refund everything if the event is cancelled.

## Interaction design

`/balance [user]`, `/daily` (cooldown in the DB: `last_daily`), `/pay user amount`, `/shop`, `/buy item`, game commands with a `stake` integer option (`min_value`, `max_value`), `/odds`, `/economy config` (admins). Results as an ephemeral reply or a public message with `allowed_mentions` `parse: []` (R8). Offer per-user **self-exclusion** (`/economy pause 30d`) and per-guild switches to disable games, even with play money: it is cheap and shows care.

## Scaling path

The ledger in Postgres handles far more bets than a single guild produces; keep one transaction per action. A busy multi-guild bot shards events by guild, and every wallet belongs to exactly one guild, so writes never cross shards. Leaderboards read `wallets` with an index on `(guild_id, balance DESC)`. A cache server is not needed; never keep balances only in memory or in a cache.

## Pitfalls

- Read-modify-write balances (`balance = old + delta` computed in code): races create money. Use conditional SQL updates.
- Paying out before the debit commits, or settling twice on a double click.
- Floats for currency; negative or zero stakes; stakes above the maximum via a hand-crafted request (validate server-side even though Discord enforces `min_value`/`max_value`).
- Alt accounts farming `/daily` and transferring to a main: rate-limit transfers, consider account age (the snowflake gives creation time) and a delay before new members can send currency.
- Using message content to score activity, which needs a privileged intent (R2); count events instead (`bots-community.md`).
- Logging seeds, or storing message content with bets (R14).

## Start from

`bot-discordjs-ts` or `bot-discordpy` (Gateway) or `http-interactions-worker` (commands only). Monetized extras: `discord-monetization`, after the policy table above says the design allows it.
