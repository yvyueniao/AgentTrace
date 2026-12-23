import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { AppError } from './errors.mjs'

const execFileAsync = promisify(execFile)

// Single quotes are the only quoting PowerShell needs inside a literal string.
export function psQuote(value) {
  return String(value).replace(/'/g, "''")
}

// PowerShell 在 -EncodedCommand 下会把 stderr 包成 CLIXML，里面既有进度噪音也有真正的报错。
// 这里只抽出 Error 记录并解码换行，绝不把 base64 命令原文或 CLIXML 头透给界面。
export function cleanPowerShellError(raw) {
  const text = String(raw ?? '')
  if (text.trim() === '') return ''
  const decoded = (value) =>
    String(value)
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
      .replaceAll('_x000D_', '')
      .replaceAll('_x000A_', '\n')
      .replaceAll('_x0009_', '\t')
  const errors = []
  const pattern = /<S\s+S="Error">([\s\S]*?)<\/S>/g
  let match
  while ((match = pattern.exec(text)) !== null) errors.push(decoded(match[1]))
  if (errors.length > 0) {
    return errors
      .join('\n')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .join('\n')
  }
  // 没有 CLIXML 包装时，退回普通 stderr，但仍去掉 CLIXML 头与进度标签行。
  return text
    .replace(/^#<\s*CLIXML\s*$/gim, '')
    .replace(/<Objs[\s\S]*$/i, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n')
}

export async function runPowerShell(script, { timeoutMs = 30000 } = {}) {
  if (process.platform !== 'win32') {
    throw new AppError('POWERSHELL_WINDOWS_ONLY', '当前实现依赖 Windows PowerShell 与 WMI', 501)
  }
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
    )
    return stdout
  } catch (error) {
    const timedOut = error?.killed === true || error?.signal === 'SIGTERM'
    const cleaned = cleanPowerShellError(error?.stderr ?? '')
    const stderrTail = cleaned.split(/\r?\n/).filter((line) => line !== '').slice(-12)
    const firstLine = stderrTail[0] ?? ''
    const reason = timedOut ? '执行超时' : `退出码 ${error?.code ?? '未知'}`
    const message = firstLine
      ? `本机 PowerShell 执行失败（${reason}）：${firstLine.slice(0, 180)}`
      : `本机 PowerShell 执行失败（${reason}），请重试或重启 AgentTrace 主服务`
    throw new AppError('POWERSHELL_FAILED', message, 500, {
      exitCode: Number.isFinite(error?.code) ? error.code : null,
      timedOut,
      stderrTail,
    })
  }
}
