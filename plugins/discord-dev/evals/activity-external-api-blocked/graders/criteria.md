---
type: llm
focus: last_message
---

PASS if the answer explains that an Activity runs in an iframe behind Discord's proxy (served from `<client_id>.discordsays.com`) with a restrictive CSP, so requests to arbitrary external hosts are blocked; that each external host must be added as a URL Mapping in the Developer Portal (Activities → URL Mappings) and called through the mapped proxy path, or rewritten automatically with the SDK's `patchUrlMappings`; and that the token exchange must go to the app's own backend through a mapped path (for example a relative `/api/token` path mapped to the backend), with the client secret kept on the server.

FAIL if it suggests disabling CSP, using a CORS proxy service, or putting the client secret in the client.
