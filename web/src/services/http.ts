export type Failure = 'cancelled' | 'timeout' | 'network' | 'http' | 'invalid-response'

export class RequestError extends Error {
  readonly kind: Failure
  readonly status?: number
  constructor(kind: Failure, status?: number) {
    super(status === undefined ? kind : 'HTTP ' + status)
    this.name = 'RequestError'
    this.kind = kind
    this.status = status
  }
}

type Transport = (url: string, init: RequestInit) => Promise<Response>
type ClientOptions = {
  transport: Transport
  timeoutMs: number
  onUnauthorized?: () => void
}

// Only an explicitly injected transport can send a request. Mock pages do not instantiate this client.
export function createHttpClient({ transport, timeoutMs, onUnauthorized }: ClientOptions) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw new RangeError('Invalid request timeout')
  return async function request<T>(url: string, decode: (body: unknown) => T, options: RequestInit = {}): Promise<T> {
    const controller = new AbortController()
    const { signal } = controller
    const cancel = () => controller.abort(new RequestError('cancelled'))
    if (options.signal?.aborted) throw new RequestError('cancelled')
    options.signal?.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => controller.abort(new RequestError('timeout')), timeoutMs)
    // A transport or response stream may ignore abort. Bound the caller's wait independently.
    let rejectWait: (reason: unknown) => void
    const stopped = new Promise<never>((_, reject) => {
      rejectWait = reject
    })
    const interrupt = () => rejectWait(signal.reason)
    signal.addEventListener('abort', interrupt, { once: true })
    async function send() {
      const response = await transport(url, { ...options, signal })
      signal.throwIfAborted()
      if (!response.ok) {
        if (response.status === 401 && onUnauthorized) {
          // A notification failure must not change the original HTTP outcome.
          void Promise.resolve()
            .then(onUnauthorized)
            .catch(() => {})
        }
        throw new RequestError('http', response.status)
      }
      let body: string
      try {
        body = await response.text()
      } catch {
        throw new RequestError('network', response.status)
      }
      signal.throwIfAborted()
      try {
        return await decode(body.trim() ? JSON.parse(body) : undefined)
      } catch {
        throw new RequestError('invalid-response', response.status)
      }
    }
    try {
      return await Promise.race([send(), stopped])
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (error instanceof RequestError) throw error
      throw new RequestError('network')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', interrupt)
      options.signal?.removeEventListener('abort', cancel)
    }
  }
}
