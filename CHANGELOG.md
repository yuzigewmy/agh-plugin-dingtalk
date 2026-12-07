# Changelog

## 0.3.13

- Publish under the `@yuzigewmy` package scope and authorize the
  repository owner to submit this release to the AGH market.

## 0.3.12

- Update the bundled WebSocket dependency to `ws` 8.23.0 to address CVE-2026-140009.

## 0.3.11

- Deliver published session images, MP4 videos with readable duration, and downloadable files as native DingTalk messages.
- Mark valid non-ASCII UTF-8 text uploads for DingTalk mobile previews. Keep media delivery receipts separate from interactive cards.

## 0.3.10

- Finish DingTalk QR binding on the first fresh private text received by the authorized bot.
- Consume the binding message and suppress replay of its message ID. Preserve verified account identity and the existing recipient scope during upgrades and reauthorization.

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
