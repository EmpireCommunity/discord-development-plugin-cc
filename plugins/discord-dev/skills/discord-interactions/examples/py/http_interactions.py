# Minimal HTTP interactions endpoint (Python 3.10+, standard library + PyNaCl).
# Verifies the Ed25519 signature, answers PING and one slash command inline.
# For production use a real ASGI/WSGI server and keep the same verification logic.
#
#   pip install pynacl
#
# .env.example
#   DISCORD_PUBLIC_KEY=
#   PORT=8000

from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey

VERIFY_KEY = VerifyKey(bytes.fromhex(os.environ["DISCORD_PUBLIC_KEY"].strip()))

# Numeric values from https://docs.discord.com/developers/interactions/receiving-and-responding
PING, APPLICATION_COMMAND = 1, 2
PONG, CHANNEL_MESSAGE_WITH_SOURCE = 1, 4
EPHEMERAL = 1 << 6


def is_valid_signature(signature: str | None, timestamp: str | None, raw_body: bytes) -> bool:
    if not signature or not timestamp:
        return False
    try:
        # Signed message = timestamp + raw body, exactly as received.
        VERIFY_KEY.verify(timestamp.encode() + raw_body, bytes.fromhex(signature))
        return True
    except (BadSignatureError, ValueError):
        return False


class InteractionHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802 (http.server naming)
        raw_body = self.rfile.read(int(self.headers.get("Content-Length", 0)))

        # Verify BEFORE parsing; Discord probes with invalid signatures and expects 401.
        if not is_valid_signature(
            self.headers.get("X-Signature-Ed25519"), self.headers.get("X-Signature-Timestamp"), raw_body
        ):
            self.send_response(401)
            self.end_headers()
            return

        interaction = json.loads(raw_body)

        if interaction["type"] == PING:
            self._send_json(200, {"type": PONG})
            return

        if interaction["type"] == APPLICATION_COMMAND and interaction["data"]["name"] == "ping":
            # Inline response: the HTTP response body is the interaction response (3 s deadline).
            self._send_json(200, {"type": CHANNEL_MESSAGE_WITH_SOURCE, "data": {"content": "Pong!", "flags": EPHEMERAL}})
            return

        self._send_json(400, {"error": "unknown interaction"})


if __name__ == "__main__":
    # Threaded, so one slow request cannot hold up others past the 3 s deadline.
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8000"))), InteractionHandler).serve_forever()
