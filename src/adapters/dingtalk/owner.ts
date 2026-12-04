import { createHash } from 'node:crypto'

export const bindingChallenge = /^AGH LINK [a-f0-9]{32}$/

export function dingtalkOwner(credentials: Record<string, string>) {
  const { clientId, robotCode, ownerUserId, ownerChatId, bindingMessageId } = credentials
  if (
    typeof clientId !== 'string' || !clientId.trim() ||
    typeof robotCode !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(robotCode) ||
    typeof ownerUserId !== 'string' || !/^[^\s\p{Cc}]{1,256}$/u.test(ownerUserId) ||
    typeof ownerChatId !== 'string' || !/^[^:\s\p{Cc}]{1,256}$/u.test(ownerChatId)
  ) return undefined
  const accountId = createHash('sha256')
    .update(JSON.stringify([clientId, robotCode, ownerUserId, ownerChatId]))
    .digest('hex')
  return { robotCode, userId: ownerUserId, chatId: ownerChatId, accountId, bindingMessageId }
}

export function credentialAccountKey(credentials: Record<string, string>): string | undefined {
  // DingTalk shares Stream delivery across connections for an app. Give Host a single lookup key
  // per app, and use the verified chat's accountId to authorize which identity can rebind it.
  if (!dingtalkOwner(credentials)) return undefined
  return createHash('sha256').update(credentials.clientId).digest('hex')
}
