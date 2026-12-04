import { afterEach, expect, it, vi } from 'vitest'
import { dingtalkProvider } from '../src/index.js'
import type { RawRobotMessage } from '../src/adapters/dingtalk/gateway.js'

const streams = vi.hoisted(() => [] as Array<{
  emit(message: RawRobotMessage): Promise<void>
  connected: boolean
}>)
const transport = vi.hoisted(() => ({ ready: true }))

vi.mock('dingtalk-stream', () => ({ DWClient: class {
  connected = false
  private onMessage?: (event: { headers: { messageId: string }; data: string }) => Promise<void>

  constructor() { streams.push(this) }
  registerCallbackListener(topic: string, callback: typeof this.onMessage) {
    if (topic.endsWith('/messages/get')) this.onMessage = callback
  }
  async connect() { this.connected = transport.ready }
  async disconnect() { this.connected = false }
  async emit(message: RawRobotMessage) {
    await this.onMessage?.({ headers: { messageId: message.msgId }, data: JSON.stringify(message) })
  }
} }))

const proofMessage: RawRobotMessage = {
  msgId: 'ding-msg-1', conversationType: '1', conversationId: 'ding-dm-1',
  senderStaffId: 'staff-owner', robotCode: 'verified-bot', msgtype: 'text',
  text: { content: 'Hello, bot' }, createAt: 1,
}
const retiredChallenge = `AGH LINK ${'a'.repeat(32)}`

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const scanUrl = 'https://open-dev.dingtalk.com/page/cli?user_code=scan-code'

function installRegistration(url = scanUrl) {
  let authorized = false
  const fetch = vi.fn(async (input: string, init: RequestInit) => {
    expect(init.redirect).toBe('error')
    const body = JSON.parse(String(init.body))
    if (input === 'https://oapi.dingtalk.com/app/registration/init') {
      expect(body).toEqual({ source: 'DING_DWS_CLAW' })
      return Response.json({ errcode: 0, nonce: 'registration-nonce' })
    }
    if (input === 'https://oapi.dingtalk.com/app/registration/begin') {
      expect(body).toEqual({ nonce: 'registration-nonce' })
      return Response.json({ errcode: 0, verification_uri_complete: url, device_code: 'device-proof', expires_in: 120, interval: 3 })
    }
    if (input === 'https://oapi.dingtalk.com/app/registration/poll') {
      expect(body).toEqual({ device_code: 'device-proof' })
      return Response.json(authorized
        ? { errcode: 0, status: 'SUCCESS', client_id: 'app-id', client_secret: 'app-secret' }
        : { errcode: 0, status: 'WAITING' })
    }
    if (input.endsWith('/oauth2/accessToken')) return Response.json({ accessToken: 'test-access', expireIn: 7200 })
    if (input.endsWith('/robot/oToMessages/batchSend')) {
      expect(body).toMatchObject({ robotCode: 'verified-bot', userIds: ['staff-owner'] })
      return Response.json({ processQueryKey: 'sent-to-owner' })
    }
    throw new Error(`Unexpected endpoint ${input}`)
  })
  vi.stubGlobal('fetch', fetch)
  return { authorize: () => { authorized = true } }
}

afterEach(() => {
  streams.length = 0
  transport.ready = true
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('binds on the first fresh private text and routes only subsequent messages in the verified DM', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const registration = installRegistration()
  const { signal } = new AbortController()
  const flow = await dingtalkProvider.startAuth!({ mode: 'qr', config: null, signal, log })
  expect(await flow.next(signal)).toMatchObject({ state: 'qr', qrPayload: `${scanUrl}&source=DING_DWS_CLAW` })
  vi.setSystemTime(Date.now() + 3000)
  expect(await flow.next(signal)).toMatchObject({ state: 'qr' })
  expect(streams).toHaveLength(0)

  registration.authorize()
  vi.setSystemTime(Date.now() + 3000)
  const step = await flow.next(signal)
  expect(step).toMatchObject({ state: 'scanned' })
  expect(JSON.stringify(step)).not.toMatch(/app-secret|AGH LINK/)
  const temporary = streams[0]!
  const first = { ...proofMessage, createAt: Date.now() }
  for (const ignored of [
    { ...first, createAt: Date.now() - 1 },
    { ...first, createAt: 'invalid timestamp' },
    { ...first, conversationType: '2' as const },
    { ...first, msgtype: 'picture' as const },
    { ...first, text: { content: '  ' } },
    { ...first, text: { content: retiredChallenge } },
    { ...first, robotCode: undefined },
    { ...first, msgId: '' },
  ]) {
    await temporary.emit(ignored)
    expect(await flow.next(signal)).toEqual(step)
  }
  await temporary.emit({ ...first, createAt: String(first.createAt) })
  await temporary.emit({ ...first, senderStaffId: 'other-staff', msgId: 'later' })
  const completed = await flow.next(signal)
  expect(temporary.connected).toBe(false)
  expect(completed).toMatchObject({ state: 'completed', accountMeta: { accountId: expect.stringMatching(/^[0-9a-f]{64}$/) } })
  if (completed.state !== 'completed') throw new Error('expected completion')
  const accountId = completed.accountMeta?.accountId
  expect(completed.credentials).toMatchObject({
    ownerUserId: first.senderStaffId, ownerChatId: first.conversationId, bindingMessageId: first.msgId,
  })
  expect(JSON.stringify(completed.credentials)).not.toContain(first.text?.content)
  const accountKey = dingtalkProvider.credentialAccountKey!(completed.credentials)
  expect(accountKey).toMatch(/^[0-9a-f]{64}$/)
  expect(dingtalkProvider.credentialAccountKey!({ ...completed.credentials, clientSecret: 'rotated' })).toBe(accountKey)
  expect(dingtalkProvider.credentialAccountKey!({ ...completed.credentials, ownerChatId: 'different-dm' })).toBe(accountKey)
  expect(dingtalkProvider.credentialAccountKey!({ ...completed.credentials, ownerUserId: 'different-user' })).toBe(accountKey)
  expect(dingtalkProvider.credentialAccountKey!({ ...completed.credentials, clientId: 'different-app' })).not.toBe(accountKey)

  const adapter = await dingtalkProvider.create({ config: null })
  const onEvent = vi.fn()
  const onStateChange = vi.fn()
  await adapter.connect({ credentials: completed.credentials, signal, log, onEvent, onStateChange })
  try {
    expect(onStateChange).toHaveBeenCalledWith({ status: 'connected', accountId })
    expect(adapter.capabilities().read?.chats).toBe(true)
    await expect(adapter.listChats!({})).resolves.toEqual({ chats: [{ id: 'ding-dm-1', chatType: 'dm' }] })
    const message = { blocks: [{ kind: 'text' as const, markdown: 'from Harness' }] }
    await expect(adapter.send({ chatId: 'ding-dm-1', accountId }, message)).resolves.toMatchObject({
      messageId: 'sent-to-owner', accountId, chatType: 'dm',
    })
    await expect(adapter.send({ chatId: 'other-chat' }, message)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
    await expect(adapter.send({ chatId: 'ding-dm-1', accountId: 'other-bot' }, message)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
    const live = streams[1]!
    await live.emit({ ...proofMessage, senderStaffId: 'other-staff' })
    await live.emit({ ...proofMessage, conversationId: 'other-chat' })
    await live.emit({ ...proofMessage, conversationType: '2' })
    await live.emit({ ...proofMessage, robotCode: 'other-bot' })
    await live.emit({ ...first, msgId: 'old-challenge', text: { content: retiredChallenge } })
    await live.emit(first)
    await live.emit({ ...first, msgId: 'next-message', text: { content: 'What can you do?' } })
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(1))
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ accountId, messageId: 'next-message' }))
    expect(adapter.toSession(onEvent.mock.calls[0]![0], { tenant: 'tenant', agent: 'agent' })).toMatchObject({
      sessionKey: 'agnes:tenant:agent:dingtalk:dm:ding-dm-1',
      content: [{ type: 'text', text: 'What can you do?' }],
    })
  } finally { await adapter.disconnect() }

  const legacyCredentials = { ...completed.credentials }
  delete legacyCredentials.bindingMessageId
  expect(dingtalkProvider.credentialAccountKey!(legacyCredentials)).toBe(accountKey)
  const restored = await dingtalkProvider.create({ config: null })
  await restored.connect({ credentials: { ...legacyCredentials, clientSecret: 'rotated' }, signal, log, onEvent, onStateChange })
  expect(onStateChange).toHaveBeenLastCalledWith({ status: 'connected', accountId })
  await restored.disconnect()

  const changed = await dingtalkProvider.create({ config: null })
  await changed.connect({
    credentials: { ...completed.credentials, ownerChatId: 'different-dm', ownerUserId: 'other-staff' },
    signal, log, onEvent, onStateChange,
  })
  expect(onStateChange).toHaveBeenLastCalledWith({ status: 'connected', accountId: expect.not.stringContaining(accountId!) })
  await changed.disconnect()
  expect(JSON.stringify(Object.values(log).flatMap(writer => writer.mock.calls))).not.toMatch(/AGH LINK|app-secret|Hello, bot/)
})

it('rejects an untrusted QR URL without starting a temporary Stream', async () => {
  installRegistration('https://open-dev.dingtalk.com.evil.example/page/cli?user_code=scan-code')
  const controller = new AbortController()
  const start = { mode: 'qr' as const, config: null, signal: controller.signal, log }
  const flow = await dingtalkProvider.startAuth!(start)
  expect(await flow.next(start.signal)).toMatchObject({ state: 'failed' })
  expect(streams).toHaveLength(0)
})

it.each(['cancel', 'expire'] as const)('ignores a late private text and closes the temporary Stream on %s', async (end) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { signal } = new AbortController()
  const registration = installRegistration()
  const flow = await dingtalkProvider.startAuth!({ mode: 'qr', config: null, signal, log })
  expect(await flow.next(signal)).toMatchObject({ state: 'qr' })
  registration.authorize()
  vi.setSystemTime(Date.now() + 3000)
  const step = await flow.next(signal)
  expect(step).toMatchObject({ state: 'scanned' })
  if (end === 'cancel') await flow.cancel!()
  else vi.setSystemTime(Date.now() + 120_000)
  await streams[0]!.emit({ ...proofMessage, createAt: Date.now() })
  expect(await flow.next(signal)).toMatchObject({ state: 'expired' })
  expect(streams[0]?.connected).toBe(false)
})

it('does not report a ready proof or bound chat when SDK startup resolves without connecting', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { signal } = new AbortController()
  const registration = installRegistration()
  const flow = await dingtalkProvider.startAuth!({ mode: 'qr', config: null, signal, log })
  expect(await flow.next(signal)).toMatchObject({ state: 'qr' })
  transport.ready = false
  registration.authorize()
  vi.setSystemTime(Date.now() + 3000)
  expect(await flow.next(signal)).toMatchObject({ state: 'failed' })
  const adapter = await dingtalkProvider.create({ config: null })
  const onStateChange = vi.fn()
  await expect(adapter.connect({
    credentials: {
      clientId: 'app-id', clientSecret: 'app-secret', robotCode: 'verified-bot',
      ownerUserId: 'staff-owner', ownerChatId: 'ding-dm-1',
    },
    log, signal, onEvent() {}, onStateChange,
  })).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
  expect(onStateChange).not.toHaveBeenCalled()
  await expect(adapter.listChats!({})).resolves.toEqual({ chats: [] })
})
