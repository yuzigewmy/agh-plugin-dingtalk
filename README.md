# AGH DingTalk channel

English | [简体中文](README.zh-CN.md)

![DingTalk](assets/dingtalk.png)

`@yuzigewmy/channel-dingtalk` **0.3.13**. DingTalk Stream channel using the AGH channel bridge.

## Requirements

AGH contract version >=0.1.0 **with verified channel binding and Extension API ^5.26.0**, and Node.js >=24.10. Scanning requires a DingTalk account permitted to register a Stream bot and send it a private message.

## Install

Once listed, install through **Plugins → Market** and review its permissions. The Git source below follows the fork's `main` branch. To pin an install, replace `main` with the full commit SHA.

```sh
agh plugins add git:https://github.com/yuzigewmy/agh-plugin-dingtalk.git#main
```

Release commits include the complete `dist/` runtime, local icon and third-party notices; consumers do not need npm install or a sibling AGH checkout. A `.tgz` archive can also be installed from **Plugins → Add plugin**. Inspect the requested network, credential, storage and managed-service capabilities before trusting and enabling it.

## Bind a bot

1. Open **Plugins → Channels → DingTalk**, choose **Bind bot**, and approve in AGH.
2. Scan the QR code in DingTalk and complete the registration. When AGH asks for a message, send a private text to the bot from the DingTalk account you want to connect.
3. Once the bot is bound, choose **Enter conversation** on its card. Subsequent messages in that private chat synchronize with the AGH conversation.

For a new binding, the first private text received during setup selects the chat and is consumed by binding. The host saves the app credentials and the verified private chat in its credential store. The binding can continue using the current conversation if DingTalk reauthorizes the same app for the same chat.

Existing managed connections can continue using saved app credentials and an optional card template. See the [Chinese guide](README.zh-CN.md) for provisioning, attachment limits and recovery.

## Receive files in DingTalk

AGH sends published session attachments of up to 20 MB as native DingTalk messages. Images open in the chat. MP4 videos with readable duration play as videos, while other files can be downloaded. The adapter adds a UTF-8 BOM to valid non-ASCII `.txt` uploads when needed for DingTalk’s mobile preview. The original in AGH keeps its original bytes.

## Development

The committed runtime is usable without development dependencies. For a source build use Node.js 24.20.0 and `npm ci --ignore-scripts`, then `npm run build`. To typecheck and test, first build the matching [AGH source](https://github.com/AgnesAI-Labs/agnes-harness) with its documented toolchain, set `AGH_SOURCE` to that checkout, and run:

```sh
npm run prepareSdk
npm run typecheck
npm test
npm run build
```

`prepareSdk` generates ignored local SDK links and `tsconfig.local.json`. Never commit local type mappings, credentials, account exports or machine configuration. Review the rebuilt `dist/` and `NOTICE` before committing a release. Keep package, provider and channel manifest versions aligned, then create a matching `vX.Y.Z` tag.

## Validation and license

See [VALIDATION.md](VALIDATION.md) for executed checks and untested environments, [CHANGELOG.md](CHANGELOG.md) for release changes, and [PROVENANCE.md](PROVENANCE.md) for source and icon attribution. Windows has been exercised locally; macOS/Linux and platform-account coverage are described in the validation record, not implied by pure JavaScript packaging.

Apache-2.0. Bundled dependency licenses are retained in [NOTICE](NOTICE). Platform trademarks belong to their respective owners; this independent adapter is not an endorsement by DingTalk.
