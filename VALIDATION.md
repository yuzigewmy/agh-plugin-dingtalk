# Validation — 2026-11-06 — 0.3.2

Windows x64, Node v24.20.0 and pnpm 10.34.5, through the Harness fixed toolchain entry.

- 8 files / 69 tests and TypeScript validation cover the standalone adapter.
- The full simulated reply path uses the real DingTalk gateway implementation and adapter with an injected Stream transport and HTTP server responses: app credentials only, authenticated callback robotCode, incoming DM -> existing bound AGH session -> projected assistant response -> DingTalk batchSend endpoint.
- Requests use the observed robotCode and the sender's staffId, contain a non-empty title and the assistant response, exclude pre-binding history, and do not create channel-owned sessions or invoke card APIs when no template is configured.
- Explicit robotCode overrides callbacks; changing credentials clears learned identity and rejects callbacks from the retired credential version. Existing card, attachment, reconnect and callback tests remain covered.
- No public AGH API, new dependencies or credential grants are introduced. No live DingTalk message or user installation was changed. Real platform delivery requires manual verification after updating the plugin.

## Marketplace release 0.3.8 (2026-11-09)

- Executed on Node v24.20.0 with the AGH repository toolchain entry.
- prepareSdk, typecheck, tests and the independent runtime build passed.
- Unit tests: 89 passed. Legacy 5.7 error-message assertions in DingTalk/Feishu were aligned with the existing 5.8 implementation requirement.
- Release files are explicitly staged; generated SDK paths, node_modules, backup directories, local logs and prior archives are excluded.
- This release changes distribution metadata, portable development configuration, documentation and version stamps; it does not add platform capabilities or establish new live-account/macOS/Linux acceptance.

## Verified bot onboarding 0.3.9

- Tested on macOS using Node v24.20.0 against the AGH Extension API 5.26.0 public contracts. `npm run prepareSdk`, `npm run typecheck`, `npm test`, `npm run build`, `node --check dist/index.mjs`, and `npm pack --dry-run` passed.
- 9 files and 94 tests cover existing behavior and the new QR flow. The new flow exercises the real gateway with a simulated official registration API and SDK transport. It covers one-time private-chat verification, scope isolation, secret rotation, cancellation, expiry, and SDK startup that resolves without connecting.
- Live verification requires a DingTalk account allowed to register a Stream bot. Confirm that the vendor returns the same app when reauthorizing it and that the private-chat challenge arrives during that workflow.

## First private message binding 0.3.10

- Node v24.20.0 on macOS. Typecheck, 94 tests in nine files, build, bundled-provider validation, and packaging dry run passed.
- The simulated Stream verifies the first fresh private text, disregards expired callbacks and the previous release's link command, and treats both documented millisecond timestamp representations consistently. The test covers excluding the binding message from subsequent delivery and preserving the previous account identity on reconnect.
- Live DingTalk QR and messaging were outside this test run.

## Native media delivery 0.3.11

- Node v24.20.0 on macOS. Typecheck, 95 tests in nine files, build, bundled-provider validation, and packaging dry run passed.
- The real adapter and gateway with a simulated Stream and HTTP responses cover native image, video, and file messages to the verified user. The fixtures verify MP4 duration, TXT preview bytes, mixed message order, vendor refusal, cancellation before final sending, and media references that cannot update cards.
- Visual playback and preview in a live DingTalk account still require validation.
