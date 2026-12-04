import type { ChannelAuthFlow, ChannelAuthStartInput, ChannelAuthStep } from '../../adapter.js'
import { toEvent } from './events.js'
import { createRealGateway, type DingtalkCredentials, type RealDingtalkGateway } from './gateway-real.js'
import { bindingChallenge, dingtalkOwner } from './owner.js'

const registrationRoot = 'https://oapi.dingtalk.com/app/registration'
const registrationSource = 'DING_DWS_CLAW'
const failed: ChannelAuthStep = {
  state: 'failed', code: 'dingtalk-registration-failed',
  message: '钉钉机器人授权失败，请重新扫码。 / DingTalk authorization failed. Please scan a new QR code.',
}
const expired: ChannelAuthStep = { state: 'expired' }

function registrationQr(value: Record<string, unknown>): URL {
  const raw = value.verification_uri_complete
  if (typeof raw !== 'string' || raw.length > 4096) throw new Error('Invalid DingTalk verification URL')
  const url = new URL(raw)
  const codes = url.searchParams.getAll('user_code')
  const sources = url.searchParams.getAll('source')
  if (
    url.origin !== 'https://open-dev.dingtalk.com' || url.username || url.password || url.hash ||
    !['/page/cli', '/openapp/registration/openClaw'].includes(url.pathname) ||
    codes.length !== 1 || !codes[0]?.trim() || (value.user_code !== undefined && value.user_code !== codes[0]) ||
    sources.length > 1 || (sources.length === 1 && sources[0] !== registrationSource)
  ) throw new Error('Invalid DingTalk verification URL')
  url.searchParams.set('source', registrationSource)
  return url
}

async function registrationRequest(
  route: 'init' | 'begin' | 'poll', body: Record<string, string>, signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${registrationRoot}/${route}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const value = await response.json() as Record<string, unknown>
  if (!response.ok || value.errcode !== 0) throw new Error('DingTalk registration request failed')
  signal.throwIfAborted()
  return value
}

export async function startDingtalkAuth(input: ChannelAuthStartInput): Promise<ChannelAuthFlow> {
  if (input.mode !== 'qr') throw new Error('DingTalk binding requires QR authorization')

  const controller = new AbortController()
  const lifetime = AbortSignal.any([input.signal, controller.signal])
  let registration: {
    deviceCode: string
    expiresAt: number
    nextPollAt: number
    pollInterval: number
    step: Extract<ChannelAuthStep, { state: 'qr' }>
  } | undefined
  let gateway: RealDingtalkGateway | undefined
  let closing: Promise<void> | undefined
  let proofStep: Extract<ChannelAuthStep, { state: 'scanned' }> | undefined
  let unregister: (() => void) | undefined
  let completed: Extract<ChannelAuthStep, { state: 'completed' }> | undefined
  let transportLost = false

  function cancel(): Promise<void> {
    unregister?.()
    registration = undefined
    proofStep = undefined
    completed = undefined
    // stop() detaches the Stream's abort listener and waits for disconnect before Host can reconnect it.
    closing ??= gateway?.stop() ?? Promise.resolve()
    controller.abort()
    return closing
  }

  const onAbort = () => { void cancel().catch(() => undefined) }
  input.signal.addEventListener('abort', onAbort, { once: true })
  unregister = () => input.signal.removeEventListener('abort', onAbort)

  async function begin(signal: AbortSignal) {
    const { nonce } = await registrationRequest('init', { source: registrationSource }, signal)
    if (typeof nonce !== 'string' || !nonce) throw new Error('Invalid DingTalk registration nonce')
    const value = await registrationRequest('begin', { nonce }, signal)
    const url = registrationQr(value)
    const { device_code: deviceCode, expires_in: seconds = 300, interval = 3 } = value
    if (
      typeof deviceCode !== 'string' || !deviceCode ||
      typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0 ||
      typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0 || interval > 120
    ) throw new Error('Invalid DingTalk registration response')
    const expiresAt = Date.now() + Math.min(seconds, 300) * 1000
    const pollInterval = Math.max(interval, 3) * 1000
    return {
      deviceCode, expiresAt, nextPollAt: Date.now() + pollInterval, pollInterval,
      step: { state: 'qr' as const, qrPayload: url.href, expiresAt: new Date(expiresAt).toISOString() },
    }
  }

  async function askForProof(credentials: Pick<DingtalkCredentials, 'clientId' | 'clientSecret'>, expiresAt: number) {
    const waitingSince = Date.now()
    const step = {
      state: 'scanned' as const,
      hint: '请向刚授权的钉钉机器人发送一条普通私聊消息，完成绑定。 / Send a private text message to the DingTalk bot to finish linking.',
    }
    gateway = createRealGateway()
    gateway.setCredentials({ ...credentials, requireConnected: true })
    await gateway.start({
      onMessage(message) {
        if (lifetime.aborted || transportLost || completed || Date.now() >= expiresAt ||
            message.conversationType !== '1' || message.msgtype !== 'text') return
        const event = toEvent(message, '', [])
        const text = event.text.trim()
        if (!text || bindingChallenge.test(text) || Date.parse(event.at) < waitingSince) return
        const ownerCredentials = {
          ...credentials,
          robotCode: message.robotCode ?? '',
          ownerUserId: event.sender.userId,
          ownerChatId: event.chat.id,
          bindingMessageId: event.messageId,
        }
        const owner = dingtalkOwner(ownerCredentials)
        if (!owner) return
        completed = { state: 'completed', credentials: ownerCredentials, accountMeta: { accountId: owner.accountId } }
      },
      onCard() {},
      onDisconnect() { transportLost = true },
    }, lifetime)
    return step
  }

  return {
    cancel,
    async next(stepSignal) {
      if (lifetime.aborted) return expired
      const signal = AbortSignal.any([lifetime, stepSignal])
      try {
        signal.throwIfAborted()
        if (!registration) {
          registration = await begin(signal)
          return registration.step
        }
        if (Date.now() >= registration.expiresAt) {
          await cancel()
          return expired
        }
        if (completed) {
          const result = completed
          await cancel()
          if (input.signal.aborted || stepSignal.aborted) return expired
          return result
        }
        if (transportLost) {
          await cancel()
          return failed
        }
        if (proofStep) return proofStep
        if (Date.now() < registration.nextPollAt) return registration.step
        registration.nextPollAt = Date.now() + registration.pollInterval
        const value = await registrationRequest('poll', { device_code: registration.deviceCode }, signal)
        if (Date.now() >= registration.expiresAt || value.status === 'EXPIRED') {
          await cancel()
          return expired
        }
        if (['40041', '40042', '40045'].includes(String(value.fail_reason))) {
          await cancel()
          return failed
        }
        if (value.status !== 'SUCCESS') return registration.step
        const { client_id: clientId, client_secret: clientSecret } = value
        if (typeof clientId !== 'string' || !clientId.trim() || typeof clientSecret !== 'string' || !clientSecret.trim())
          throw new Error('Invalid DingTalk credentials')
        proofStep = await askForProof({ clientId, clientSecret }, registration.expiresAt)
        signal.throwIfAborted()
        return proofStep
      } catch {
        const aborted = signal.aborted
        await cancel().catch(() => undefined)
        return aborted ? expired : failed
      }
    },
  }
}
