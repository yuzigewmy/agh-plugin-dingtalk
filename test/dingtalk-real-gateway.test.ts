import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createRealGateway, requestPinnedDownload } from '../src/adapters/dingtalk/gateway-real.js'
import { createDingtalkAdapter } from '../src/adapters/dingtalk/index.js'

const manifestPath = fileURLToPath(new URL('../src/adapters/dingtalk/channel.json', import.meta.url))

type FetchCall = { url: string; init: RequestInit }

function jsonFetch(routes: Record<string, (init: RequestInit) => { body: unknown; status?: number }>): {
  fetchImpl: typeof fetch
  calls: FetchCall[]
} {
  const calls: FetchCall[] = []
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    const key = Object.keys(routes).find((candidate) => url.includes(candidate))
    if (key === undefined) return new Response('not found', { status: 404 })
    const result = routes[key]?.(init)
    return new Response(JSON.stringify(result?.body), {
      status: result?.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

describe('RealDingtalkGateway', () => {
  it('sends native files into the verified DM and keeps media references out of card updates', async () => {
    const lifecycle = new AbortController()
    let uploadResult: unknown = { errcode: 0, media_id: '@fixture-upload' }
    let sendResult: unknown = { processQueryKey: 'media-delivery' }
    let cancelAfterUpload = false
    const { fetchImpl, calls } = jsonFetch({
      '/v1.0/oauth2/accessToken': () => ({ body: { accessToken: 'test-token', expireIn: 7200 } }),
      '/media/upload': () => {
        if (cancelAfterUpload) lifecycle.abort()
        return { body: uploadResult }
      },
      '/v1.0/robot/oToMessages/batchSend': (init) => ({
        body: JSON.parse(String(init.body)).msgKey === 'sampleMarkdown'
          ? { processQueryKey: 'text-delivery' } : sendResult,
      }),
    })
    const gateway = createRealGateway({ fetchImpl, streamFactory: () => ({ ...streamStub(), connected: true }) })
    const adapter = await createDingtalkAdapter(manifestPath, {
      gateway, cardTemplateId: 'test-template', rate: { perChatPerMin: 60_000 },
    })
    await adapter.connect({
      credentials: {
        clientId: 'app-key', clientSecret: 'app-secret', robotCode: 'robot',
        ownerUserId: 'owner-staff', ownerChatId: 'verified-dm',
      },
      signal: lifecycle.signal,
      onEvent() {},
      log: { info() {}, warn() {}, error() {} },
    })
    const video = Buffer.alloc(36)
    video.writeUInt32BE(36, 0)
    video.write('moov', 4)
    video.writeUInt32BE(28, 8)
    video.write('mvhd', 12)
    video.writeUInt32BE(1000, 28)
    video.writeUInt32BE(5207, 32)
    const chinese = new TextEncoder().encode('钉钉文件预览\n')
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...chinese])
    const image = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1)
    const legacyText = Uint8Array.of(0xff, 0xfe, 0x41)
    const pdf = new TextEncoder().encode('%PDF-1.4')
    const cases = [
      { name: '图.png', mime: 'image/png', bytes: image, uploadType: 'image', sent: image,
        msgKey: 'sampleImageMsg', params: { photoURL: '@fixture-upload' } },
      { name: '视频.mp4', mime: 'video/mp4', bytes: video, uploadType: 'video', sent: video,
        msgKey: 'sampleVideo', params: { videoMediaId: '@fixture-upload', videoType: 'mp4', duration: 6 } },
      { name: '下载.pdf', mime: 'application/pdf', bytes: pdf, uploadType: 'file', sent: pdf,
        msgKey: 'sampleFile', params: { mediaId: '@fixture-upload', fileName: '下载.pdf', fileType: 'pdf' } },
      { name: '中文.txt', mime: 'text/plain', bytes: chinese, uploadType: 'file', sent: bom,
        msgKey: 'sampleFile', params: { mediaId: '@fixture-upload', fileName: '中文.txt', fileType: 'txt' } },
      { name: '已有.txt', mime: 'text/plain', bytes: bom, uploadType: 'file', sent: bom,
        msgKey: 'sampleFile', params: { mediaId: '@fixture-upload', fileName: '已有.txt', fileType: 'txt' } },
      { name: '旧版.txt', mime: 'text/plain', bytes: legacyText, uploadType: 'file', sent: legacyText,
        msgKey: 'sampleFile', params: { mediaId: '@fixture-upload', fileName: '旧版.txt', fileType: 'txt' } },
      { name: '未知长度.mp4', mime: 'video/mp4', bytes: legacyText, uploadType: 'file', sent: legacyText,
        msgKey: 'sampleFile', params: { mediaId: '@fixture-upload', fileName: '未知长度.mp4', fileType: 'mp4' } },
    ]
    const target = { chatId: 'verified-dm' }
    const pdfMessage = { blocks: [{ kind: 'file' as const, name: 'x.pdf', mime: 'application/pdf', bytes: pdf }] }
    try {
      for (const item of cases) {
        const message = { blocks: [{ kind: 'file' as const, name: item.name, mime: item.mime, bytes: item.bytes }] }
        const ref = await adapter.send(target, message)
        expect(ref).toMatchObject({ chatId: 'verified-dm', chatType: 'dm', messageId: 'media-delivery' })
        expect(ref.cardBizId).toBeUndefined()
        await expect(adapter.update(ref, message)).rejects.toThrow()

        const request = calls.filter((call) => call.url.includes('/media/upload')).at(-1)!
        const form = request.init.body as FormData
        expect(form.get('type')).toBe(item.uploadType)
        const media = form.get('media')
        expect(media).toBeInstanceOf(Blob)
        expect(new Uint8Array(await (media as Blob).arrayBuffer())).toEqual(new Uint8Array(item.sent))
        const send = JSON.parse(String(calls.at(-1)?.init.body))
        expect(send).toMatchObject({ userIds: ['owner-staff'], robotCode: 'robot', msgKey: item.msgKey })
        expect(JSON.parse(send.msgParam)).toEqual(item.params)
      }
      expect(chinese[0]).not.toBe(0xef)
      expect(calls.some((call) => call.url.includes('/card/'))).toBe(false)
      const mixed = await adapter.send(target, {
        ephemeral: true,
        blocks: [
          { kind: 'text', markdown: '开始' },
          ...pdfMessage.blocks,
          { kind: 'file', name: '图.png', mime: 'image/png', bytes: image },
          { kind: 'text', markdown: '结束' },
        ],
      })
      expect(mixed).toMatchObject({ messageId: 'media-delivery' })
      expect(mixed.cardBizId).toBeUndefined()
      const sends = () => calls.filter((call) => call.url.includes('/batchSend'))
      expect(sends().slice(-4).map((call) => JSON.parse(String(call.init.body)).msgKey)).toEqual([
        'sampleMarkdown', 'sampleFile', 'sampleImageMsg', 'sampleMarkdown',
      ])
      const callsBeforeRefusal = calls.length
      await expect(adapter.send({ chatId: 'other-dm' }, pdfMessage)).rejects.toThrow()
      expect(calls).toHaveLength(callsBeforeRefusal)

      uploadResult = { errcode: 400, media_id: '@fixture-upload' }
      await expect(adapter.send(target, pdfMessage)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
      expect(sends()).toHaveLength(cases.length + 4)
      uploadResult = { errcode: 0, media_id: '@fixture-upload' }
      for (const refused of [
        {},
        { processQueryKey: 'media-delivery', invalidStaffIdList: ['owner-staff'] },
        { processQueryKey: 'media-delivery', flowControlledStaffIdList: ['owner-staff'] },
      ]) {
        sendResult = refused
        await expect(adapter.send(target, pdfMessage)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
      }
      const sentBeforeCancel = sends().length
      cancelAfterUpload = true
      await expect(adapter.send(target, pdfMessage)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
      expect(sends()).toHaveLength(sentBeforeCancel)
    } finally {
      await adapter.disconnect()
    }
  })

  it('receives a defensive credential copy from the adapter before stream startup', async () => {
    const streamFactory = vi.fn(() => streamStub())
    const gateway = createRealGateway({ fetchImpl: jsonFetch({}).fetchImpl, streamFactory })
    const adapter = await createDingtalkAdapter(manifestPath, { gateway })
    const credentials = { clientId: 'key', clientSecret: 'secret', robotCode: 'robot' }

    await adapter.connect({
      credentials,
      signal: new AbortController().signal,
      onEvent() {},
      log: { info() {}, warn() {}, error() {} },
    })
    credentials.clientSecret = 'changed-after-connect'
    await expect(
      gateway.createCard('missing-template', {}, { conversationId: 'chat', conversationType: '2' }),
    ).rejects.toMatchObject({ code: 'E_CONFIG_INVALID' })

    expect(streamFactory).toHaveBeenCalledWith({
      clientId: 'key',
      clientSecret: 'secret',
      robotCode: 'robot',
    })
    await adapter.disconnect()
  })

  it.each([undefined, 'robot-1'])(
    'uses the configured or authenticated callback robot identity for sends (robotCode=%s)',
    async (robotCode) => {
      const { fetchImpl, calls } = jsonFetch({
        '/v1.0/oauth2/accessToken': () => ({ body: { accessToken: 'tok', expireIn: 7_200 } }),
        '/v1.0/robot/groupMessages/send': () => ({ body: { processQueryKey: 'pq1' } }),
        '/v1.0/card/instances/deliver': () => ({ body: { success: true } }),
        '/v1.0/card/instances': () => ({ body: { success: true } }),
      })
      const listeners = new Map<
        string,
        (message: { headers: { messageId: string }; data: string }) => Promise<void>
      >()
      const acknowledgements: Array<[string, unknown]> = []
      const gateway = createRealGateway({
        fetchImpl,
        cardTemplateId: 'tpl-1',
        streamFactory: () => ({
          registerCallbackListener: (topic, callback) => listeners.set(topic, callback),
          connect: async () => {},
          disconnect: async () => {},
          socketCallBackResponse: (messageId, body) => acknowledgements.push([messageId, body]),
        }),
      })
      gateway.setCredentials({
        clientId: 'app-key',
        clientSecret: 'app-secret',
        ...(robotCode ? { robotCode } : {}),
      })
      const seen: unknown[] = []
      await gateway.start(
        { onMessage: (message) => seen.push(message), onCard: () => {}, onDisconnect: () => {} },
        new AbortController().signal,
      )

      await listeners.get('/v1.0/im/bot/messages/get')?.({
        headers: { messageId: 'header-1' },
        data: JSON.stringify({
          msgId: 'message-1',
          robotCode: 'robot-observed',
          conversationId: 'chat-1',
          conversationType: '2',
          senderStaffId: 'staff-1',
          msgtype: 'text',
          text: { content: 'hello' },
          createAt: 1,
        }),
      })
      await expect(
        gateway.sendMarkdown({ conversationId: 'chat-1', conversationType: '2' }, 'title', 'markdown'),
      ).resolves.toEqual({ processQueryKey: 'pq1' })
      await gateway.createCard(
        'track-1',
        { cardParamMap: { title: 'hello' } },
        { conversationId: 'chat-1', conversationType: '2' },
      )

      expect(calls.filter((call) => call.url.includes('/oauth2/accessToken'))).toHaveLength(1)
      expect(calls.every((call) => call.init.redirect === 'error')).toBe(true)
      const send = calls.find((call) => call.url.endsWith('/v1.0/robot/groupMessages/send'))
      expect(JSON.parse(String(send?.init.body))).toMatchObject({
        robotCode: robotCode ?? 'robot-observed',
        openConversationId: 'chat-1',
        msgKey: 'sampleMarkdown',
      })
      const create = calls.find((call) => call.url.endsWith('/v1.0/card/instances'))
      expect(JSON.parse(String(create?.init.body))).toMatchObject({
        cardTemplateId: 'tpl-1',
        outTrackId: 'track-1',
      })

      expect(seen).toEqual([expect.objectContaining({ msgId: 'message-1' })])
      expect(acknowledgements).toEqual([['header-1', { message: 'success', status: 'SUCCESS' }]])
      gateway.setCredentials({ clientId: 'another-app', clientSecret: 'another-secret' })
      await listeners.get('/v1.0/im/bot/messages/get')?.({
        headers: { messageId: 'retired-callback' },
        data: JSON.stringify({ robotCode: 'old-app-bot' }),
      })
      expect(seen).toHaveLength(1)
      await expect(
        gateway.sendMarkdown({ conversationId: 'chat-1', conversationType: '2' }, 'title', 'body'),
      ).rejects.toThrow('robotCode')
      await gateway.stop()
    },
  )

  it('isolates malformed callback payloads instead of treating them as transport disconnects', async () => {
    const disconnect = vi.fn()
    let callback: ((message: { headers: { messageId: string }; data: string }) => Promise<void>) | undefined
    const gateway = createRealGateway({
      fetchImpl: jsonFetch({}).fetchImpl,
      streamFactory: () => ({
        registerCallbackListener: (topic, listener) => {
          if (topic.includes('/messages/get')) callback = listener
        },
        connect: async () => {},
        disconnect: async () => {},
      }),
    })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'secret' })
    await gateway.start(
      { onMessage: () => {}, onCard: () => {}, onDisconnect: disconnect },
      new AbortController().signal,
    )

    await expect(callback?.({ headers: { messageId: 'bad-1' }, data: '{' })).resolves.toBeUndefined()
    expect(disconnect).not.toHaveBeenCalled()
  })

  it('bounds downloads without trusting content-length and rejects unsafe download URLs', async () => {
    const downloadUrl = 'https://download.example/file'
    let unsafe = false
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/oauth2/accessToken')) {
        return Response.json({ accessToken: 'tok', expireIn: 7_200 })
      }
      if (url.includes('/robot/messageFiles/download')) {
        return Response.json({ downloadUrl: unsafe ? 'file:///etc/passwd' : downloadUrl })
      }
      if (url === downloadUrl) return new Response(new Uint8Array([1, 2, 3, 4, 5]))
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const resolveHostname = vi.fn(async () => ['8.8.8.8'])
    const gateway = createRealGateway({ fetchImpl, resolveHostname, streamFactory: () => streamStub() })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'secret', robotCode: 'robot' })

    await expect(gateway.download('code', 3)).resolves.toEqual({ url: downloadUrl })
    expect(resolveHostname).toHaveBeenCalledWith('download.example')
    unsafe = true
    await expect(gateway.download('code', 3)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
  })

  it.each([
    ['https://private.example/file', ['127.0.0.1']],
    ['https://mixed.example/file', ['8.8.8.8', '169.254.169.254']],
    ['https://[::ffff:7f00:1]/file', []],
  ])('rejects a download target resolving to a private address: %s', async (downloadUrl, addresses) => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/oauth2/accessToken')) {
        return Response.json({ accessToken: 'tok', expireIn: 7_200 })
      }
      if (url.includes('/robot/messageFiles/download')) return Response.json({ downloadUrl })
      throw new Error('unsafe target was fetched')
    }) as unknown as typeof fetch
    const gateway = createRealGateway({
      fetchImpl,
      resolveHostname: async () => addresses,
      streamFactory: () => streamStub(),
    })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'secret', robotCode: 'robot' })

    await expect(gateway.download('code', 3)).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['https://download.example/file', 'https://download.example/file'],
    [
      'http://download.example/file?signature=synthetic%2Bvalue',
      'https://download.example/file?signature=synthetic%2Bvalue',
    ],
    [
      'https://download.example/file?signature=' + 'a'.repeat(6000),
      'https://download.example/file?signature=' + 'a'.repeat(6000),
    ],
  ])('normalizes safe media URLs and pins every validated DNS answer: %s', async (input, normalized) => {
    const { fetchImpl } = jsonFetch({
      '/v1.0/oauth2/accessToken': () => ({ body: { accessToken: 'tok', expireIn: 7_200 } }),
      '/v1.0/robot/messageFiles/download': () => ({
        body: { downloadUrl: input },
      }),
    })
    const attachmentRequest = vi.fn(async () => ({
      bytes: new Uint8Array([1]),
      mime: 'application/octet-stream',
    }))
    const gateway = createRealGateway({
      fetchImpl,
      resolveHostname: async () => ['8.8.8.8'],
      attachmentRequest,
      streamFactory: () => streamStub(),
    })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'secret', robotCode: 'robot' })

    await expect(gateway.download('code', 3)).resolves.toMatchObject({ bytes: new Uint8Array([1]) })
    expect(attachmentRequest).toHaveBeenCalledWith({ url: new URL(normalized), addresses: ['8.8.8.8'] }, 3)
  })

  it('the production attachment transport independently refuses private pinned addresses', async () => {
    await expect(
      requestPinnedDownload({ url: new URL('https://download.example/file'), addresses: ['127.0.0.1'] }, 3),
    ).rejects.toMatchObject({ code: 'E_CONNECT_FAILED' })
  })

  it('does not expose credentials, tokens, or backend bodies in HTTP errors', async () => {
    const { fetchImpl } = jsonFetch({
      '/v1.0/oauth2/accessToken': () => ({
        body: { detail: 'app-secret sensitive-token-123' },
        status: 500,
      }),
    })
    const gateway = createRealGateway({ fetchImpl, streamFactory: () => streamStub() })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'app-secret', robotCode: 'robot' })

    let thrown: unknown
    try {
      await gateway.sendMarkdown({ conversationId: 'chat', conversationType: '2' }, 'title', 'body')
    } catch (error) {
      thrown = error
    }
    expect(String(thrown)).not.toContain('app-secret')
    expect(String(thrown)).not.toContain('sensitive-token-123')
    expect(thrown).toMatchObject({ code: 'E_CONNECT_FAILED' })
  })
})

function streamStub() {
  return {
    registerCallbackListener() {},
    async connect() {},
    async disconnect() {},
  }
}

const sdk = vi.hoisted(() => ({ options: [] as unknown[] }))
vi.mock('dingtalk-stream', () => ({
  DWClient: class {
    constructor(options: unknown) {
      sdk.options.push(options)
    }
    registerCallbackListener() {}
    async connect() {}
    async disconnect() {}
  },
}))

describe('RealDingtalkGateway SDK client', () => {
  it('builds the SDK client with heartbeats on, so a half-open socket is dropped and reconnected', async () => {
    const gateway = createRealGateway({ fetchImpl: jsonFetch({}).fetchImpl })
    gateway.setCredentials({ clientId: 'key', clientSecret: 'secret' })
    await gateway.start({ onMessage() {}, onCard() {}, onDisconnect() {} }, new AbortController().signal)
    expect(sdk.options).toEqual([{ clientId: 'key', clientSecret: 'secret', keepAlive: true }])
    await gateway.stop()
  })
})

describe('download URL refusal categories', () => {
  it.each([
    ['http://127.0.0.1/file', ['8.8.8.8'], 'NON_PUBLIC_ADDRESS'],
    ['http://public.example:8080/file', ['8.8.8.8'], 'HTTP_CUSTOM_PORT'],
    ['https://user:password@public.example/file', ['8.8.8.8'], 'URL_CREDENTIALS'],
    ['https://localhost/file', ['8.8.8.8'], 'LOCAL_HOST'],
    ['https://public.example/file', ['8.8.8.8', '10.0.0.1'], 'NON_PUBLIC_ADDRESS'],
    ['https://public.example/file', ['198.18.0.1'], 'NON_PUBLIC_ADDRESS'],
    ['https://public.example/file', [], 'DNS_EMPTY'],
    ['https://public.example/?sig=' + 'x'.repeat(32768), ['8.8.8.8'], 'URL_TOO_LONG'],
    ['file:///local/private', ['8.8.8.8'], 'URL_PROTOCOL'],
  ])('rejects before downloading with reason %s', async (downloadUrl, addresses, reason) => {
    const { fetchImpl } = jsonFetch({
      '/v1.0/oauth2/accessToken': () => ({ body: { accessToken: 'synthetic', expireIn: 7200 } }),
      '/v1.0/robot/messageFiles/download': () => ({ body: { downloadUrl } }),
    })
    const attachmentRequest = vi.fn()
    const gateway = createRealGateway({
      fetchImpl,
      resolveHostname: async () => addresses as string[],
      attachmentRequest,
      streamFactory: () => streamStub(),
    })
    gateway.setCredentials({ clientId: 'synthetic', clientSecret: 'synthetic', robotCode: 'synthetic' })
    await expect(gateway.download('synthetic-code', 3)).rejects.toMatchObject({
      detail: { downloadUrlReason: reason },
    })
    expect(attachmentRequest).not.toHaveBeenCalled()
  })
  it('distinguishes failed DNS from non-public addresses without disclosing a signed URL', async () => {
    const { fetchImpl } = jsonFetch({
      '/v1.0/oauth2/accessToken': () => ({ body: { accessToken: 'synthetic', expireIn: 7200 } }),
      '/v1.0/robot/messageFiles/download': () => ({
        body: { downloadUrl: 'https://public.example/?signed=secret' },
      }),
    })
    const gateway = createRealGateway({
      fetchImpl,
      resolveHostname: async () => {
        throw new Error('secret resolver detail')
      },
      streamFactory: () => streamStub(),
    })
    gateway.setCredentials({ clientId: 'synthetic', clientSecret: 'synthetic', robotCode: 'synthetic' })
    try {
      await gateway.download('synthetic-code', 3)
      throw new Error('expected rejection')
    } catch (error) {
      expect(error).toMatchObject({ detail: { downloadUrlReason: 'DNS_FAILED' } })
      expect(String(error)).not.toContain('secret')
    }
  })
})
