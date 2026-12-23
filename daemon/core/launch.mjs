import { spawn } from 'node:child_process'

// Wait for a just-started web tool or static site, then open it in the default browser.
// Only loopback addresses may ever be opened: a manifest cannot talk the CLI into opening anything else.
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?(\/.*)?$/i

export function isLoopbackUrl(value) {
  return typeof value === 'string' && LOOPBACK.test(value.trim())
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Any HTTP answer, even an error status, means the port is listening.
export async function waitForUrl(url, { intervalMs = 300, timeoutMs = 15000, fetchImpl = fetch, shouldAbort } = {}) {
  if (!isLoopbackUrl(url)) throw new Error('只能等待本机回环地址')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (shouldAbort && (await shouldAbort())) return false
    try {
      await fetchImpl(url, { signal: AbortSignal.timeout(Math.max(1500, intervalMs * 2)) })
      return true
    } catch {
      /* 端口还没就绪，继续等 */
    }
    if (shouldAbort && (await shouldAbort())) return false
    await sleep(intervalMs)
  }
  return false
}

export function fileManager(target) {
  return new Promise((resolve) => {
    const [program, args] =
      process.platform === 'win32'
        ? ['explorer.exe', [target]]
        : process.platform === 'darwin'
          ? ['open', [target]]
          : ['xdg-open', [target]]
    let child
    try {
      child = spawn(program, args, { detached: true, stdio: 'ignore' })
    } catch {
      resolve({ ok: false, message: '这台电脑打不开文件夹窗口' })
      return
    }
    // explorer.exe reports a non-zero exit code even when the window opens, so only the spawn matters.
    child.once('error', () => resolve({ ok: false, message: '这台电脑打不开文件夹窗口' }))
    child.once('spawn', () => {
      child.unref()
      resolve({ ok: true })
    })
  })
}

// rundll32 takes the URL as one argument, so the loopback URL never meets a shell parser.
export function openBrowser(url) {
  return new Promise((resolve) => {
    if (!isLoopbackUrl(url)) {
      resolve({ ok: false, message: '只允许打开本机地址' })
      return
    }
    const [program, args] =
      process.platform === 'win32'
        ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
        : process.platform === 'darwin'
          ? ['open', [url]]
          : ['xdg-open', [url]]
    let child
    try {
      child = spawn(program, args, { detached: true, stdio: 'ignore' })
    } catch {
      resolve({ ok: false, message: '这台电脑没有可用的默认浏览器' })
      return
    }
    child.once('error', () => resolve({ ok: false, message: '这台电脑没有可用的默认浏览器' }))
    child.once('spawn', () => {
      child.unref()
      resolve({ ok: true })
    })
  })
}

export async function openWhenReady(url, options = {}) {
  const ready = await waitForUrl(url, options)
  if (!ready) return { opened: false, timedOut: true }
  const result = await openBrowser(url)
  return { opened: result.ok, timedOut: false, message: result.message }
}
