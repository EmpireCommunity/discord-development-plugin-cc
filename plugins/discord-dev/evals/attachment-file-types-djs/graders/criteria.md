---
type: llm
focus: last_message
---

PASS if the answer uses the `file_types` field on the ATTACHMENT option (for example `.setFileTypes('image', '.pdf')` on the attachment option builder, or `file_types: ['image', '.pdf']` in raw JSON), says the command must be re-registered for the change to apply, and says the filter only checks the file extension, so the bot must still validate the attachment (content type or contents, size) on receipt.

FAIL if it says Discord cannot restrict file types in slash command options, or presents the filter as a full content check.
