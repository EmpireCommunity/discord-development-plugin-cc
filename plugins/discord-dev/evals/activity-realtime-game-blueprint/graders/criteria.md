---
type: "llm"
---

The answer recommends an authoritative game server that owns the live state, with players connecting to it over WebSockets through Discord's proxy (URL mappings), not peer to peer (it says or implies WebRTC/peer-to-peer is not supported). It keys each game room by the Activity instance ID rather than by channel or guild ID, and it does not claim that two groups in the same channel at the same time get separate instances (everyone who opens the app in a channel while it runs joins the same instance; a later launch after everyone left gets a new instance ID). It validates player input on the server instead of trusting the client, and keeps the OAuth2 code exchange and client secret on the backend. It does not suggest storing the authoritative game state only in one player's client.
