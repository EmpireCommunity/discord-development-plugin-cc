---
type: "llm"
---

The answer identifies close code 4011 as "sharding required", explains that each shard can serve at most 2,500 guilds, and shows how to shard in discord.js (ShardingManager or the client `shards` option, using the recommended shard count from Get Gateway Bot), including that shard state is per process.
