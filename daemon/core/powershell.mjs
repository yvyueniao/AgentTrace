import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// Single quotes are the only quoting PowerShell needs inside a literal string.
export function psQuote(value) {
  return String(value).replace(/'/g, "''")
}

export async function runPowerShell(script, { timeoutMs = 30000 } = {}) {
  if (process.platform !== 'win32') throw new Error('当前实现依赖 Windows PowerShell 与 WMI')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  )
  return stdout
}
