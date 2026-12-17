// 守护进程统一响应信封：成功 { ok: true, data }，失败 { ok: false, error: { code, message, details } }。
// 通用 HTTP 客户端只保留状态码，这里需要保留后端给出的中文原因与错误码，所以单独封装。
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: unknown
  constructor(code: string, message: string, status = 0, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
  }
}

export type ApiCallOptions = {
  method?: string
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}
export type ApiCall = <T>(path: string, options?: ApiCallOptions) => Promise<T>

type Envelope = { ok?: boolean; data?: unknown; error?: { code?: string; message?: string; details?: unknown } }

export function createApiClient(baseUrl: string, transport: typeof fetch = (...args) => fetch(...args)): ApiCall {
  return async function call<T>(path: string, options: ApiCallOptions = {}): Promise<T> {
    const { method = 'GET', body, signal, timeoutMs = 15000 } = options
    if (signal?.aborted) throw new ApiError('CANCELLED', '请求已取消')
    const controller = new AbortController()
    const cancel = () => controller.abort(new ApiError('CANCELLED', '请求已取消'))
    signal?.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => controller.abort(new ApiError('TIMEOUT', '本机守护进程响应超时')), timeoutMs)
    try {
      const response = await transport(baseUrl + path, {
        method,
        signal: controller.signal,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let payload: Envelope | undefined
      try {
        payload = text.trim() ? (JSON.parse(text) as Envelope) : undefined
      } catch {
        throw new ApiError('INVALID_RESPONSE', '守护进程返回了无法解析的内容', response.status)
      }
      if (!response.ok || payload?.ok === false) {
        const error = payload?.error
        throw new ApiError(
          error?.code ?? 'HTTP_' + response.status,
          error?.message ?? '请求失败（HTTP ' + response.status + '）',
          response.status,
          error?.details,
        )
      }
      return payload?.data as T
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (controller.signal.aborted) {
        const reason = controller.signal.reason
        throw reason instanceof ApiError ? reason : new ApiError('CANCELLED', '请求已取消')
      }
      throw new ApiError('NETWORK', '无法连接本机守护进程')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }
}

export function failureText(error: unknown, fallback = '操作失败，请稍后重试') {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}
