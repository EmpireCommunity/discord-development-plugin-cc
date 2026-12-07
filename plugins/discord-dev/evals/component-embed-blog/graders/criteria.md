---
type: llm
focus: last_message
---

PASS if the answer says this is possible without a bot through Discord's Component Embeds (added to the link preview docs in October 2026): the page declares a `discord:component-embed` JSON payload that Discord renders as a Components V2 container, with link buttons only, and the site keeps its Open Graph tags as the fallback. A good answer mentions some limits (payload size, link-style buttons only) or tells the user to check the live docs and the Embed Debugger.

FAIL if it says a bot or webhook is required to show buttons, or only covers Open Graph tags.
