import assert from 'node:assert/strict'
import { test } from 'vitest'
import { createHttpClient, RequestError } from '../src/services/http.ts'
const identity = (value) => value
const fails = (kind, status) => (err) => err instanceof RequestError && err.kind === kind && err.status === status
function client(transport, timeoutMs = 1000, onUnauthorized) {
  return createHttpClient({ transport, timeoutMs, onUnauthorized })
}
test('透传请求参数，解码 JSON 与空响应', async () => {
  const request = client(async (url, init) => {
    assert.equal(url, '/items')
    assert.equal(init.method, 'POST')
    assert.equal(init.body, '{}')
    return Response.json({ total: 5 })
  })
  assert.equal(await request('/items', (data) => data.total, { method: 'POST', body: '{}' }), 5)
  assert.equal(await client(async () => new Response(null, { status: 204 }))('/empty', identity), undefined)
})

test('只在 401 时通知身份失效', async () => {
  let unauthorized = 0
  for (const status of [401, 403, 503]) {
    await assert.rejects(
      client(
        async () => new Response(null, { status }),
        1000,
        () => unauthorized++,
      )('/items', identity),
      fails('http', status),
    )
  }
  assert.equal(unauthorized, 1)
})

test('无效 JSON 和解析错误', async () => {
  await assert.rejects(client(async () => new Response('broken'))('/', identity), fails('invalid-response', 200))
  await assert.rejects(
    client(async () => Response.json(null))('/', (data) => data.total),
    fails('invalid-response', 200),
  )
})

test('断网与流中断', async () => {
  await assert.rejects(
    client(async () => {
      throw new TypeError('offline')
    })('/', identity),
    fails('network'),
  )
  const streamError = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('stream closed'))
        },
      }),
    )
  await assert.rejects(client(streamError)('/', identity), fails('network', 200))
})

test('请求前取消、途中取消、超时与超时参数校验', async () => {
  let calls = 0
  const pending = (_, { signal }) =>
    new Promise((_, reject) => {
      calls++
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  await assert.rejects(client(pending)('/', identity, { signal: AbortSignal.abort() }), fails('cancelled'))
  assert.equal(calls, 0)
  const controller = new AbortController()
  const task = client(pending)('/', identity, { signal: controller.signal })
  controller.abort()
  await assert.rejects(task, fails('cancelled'))
  await assert.rejects(client(pending, 10)('/', identity), fails('timeout'))
  assert.equal(calls, 2)
  assert.throws(() => client(pending, 0), RangeError)
})

test('底层请求或响应体忽略取消时仍能结束等待', async () => {
  const stalled = () => new Promise(() => {})
  const stalledBody = async () => ({ ok: true, status: 200, text: stalled })
  for (const transport of [stalled, stalledBody]) {
    await assert.rejects(client(transport, 15)('/', identity), fails('timeout'))
    const abort = new AbortController()
    const task = client(transport)('/', identity, { signal: abort.signal })
    await Promise.resolve()
    abort.abort()
    await assert.rejects(task, fails('cancelled'))
  }
})

test('通知钩子失败不覆盖原 HTTP 错误', async () => {
  for (const notify of [
    () => {
      throw Error('sync')
    },
    async () => {
      throw Error('async')
    },
  ]) {
    const expired = createHttpClient({
      transport: async () => new Response(null, { status: 401 }),
      timeoutMs: 100,
      onUnauthorized: notify,
    })
    await assert.rejects(expired('/', identity), fails('http', 401))
  }
})

test('超时后的 401 不触发通知', async () => {
  let unauthorized = 0
  let finish
  const delayed = new Promise((resolve) => {
    finish = resolve
  })
  await assert.rejects(
    client(
      () => delayed,
      10,
      () => unauthorized++,
    )('/', identity),
    fails('timeout'),
  )
  finish(new Response(null, { status: 401 }))
  await new Promise((resolve) => {
    setImmediate(resolve)
  })
  assert.equal(unauthorized, 0)
})
