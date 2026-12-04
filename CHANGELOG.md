# Changelog

## 0.3.9

- Add DingTalk QR registration followed by a single-use verification message in the bot's private chat.
- Discover and route only the authenticated bot and private chat for QR bindings. Restore the verified direct target from saved credentials after restart.
- Keep credential-based managed connections available and require AGH Extension API ^5.26.0 for this release.

## 0.3.8 — 2026-11-09

- Prepare the independent DingTalk channel for Git-based AGH marketplace installation.
- Provide English/Chinese package metadata, repository links, keywords and explicit AGH/Extension API requirements.
- Commit the complete portable runtime and local icon with third-party notices.
- Keep generated SDK type mappings out of tracked files; installation requires no local AGH source tree.
- Preserve existing transport, credential, binding and attachment behavior.
