import { spawn } from 'node:child_process'

export function tailLines(text, count = 40) {
  return String(text)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-count)
}

// Collects a child process into a structured result. A command that cannot be spawned resolves
// with code null and an error message instead of throwing.
function supervise(child, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    const out = []
    const err = []
    let collected = 0
    let timedOut = false
    const collect = (list, chunk) => {
      if (collected < 8 * 1024 * 1024) {
        list.push(chunk)
        collected += chunk.length
      }
    }
    child.stdout?.on('data', (chunk) => collect(out, chunk))
    child.stderr?.on('data', (chunk) => collect(err, chunk))
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({
        code: null,
        signal: null,
        stdout: '',
        stderr: error.message,
        error: error.message,
        timedOut,
        durationMs: Date.now() - startedAt,
      })
    })
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({
        code,
        signal,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        error: null,
        timedOut,
        durationMs: Date.now() - startedAt,
      })
    })
  })
}

// Direct execution without a shell: the program and its arguments are passed as given.
export function runCommand(command, args, { cwd, env = process.env, timeoutMs = 600000 } = {}) {
  return supervise(spawn(command, args, { cwd, env, windowsHide: true, shell: false }), timeoutMs)
}

// Execution through the platform shell, so a custom action may use pipes, redirection and quoted paths.
export function runShellCommand(command, { cwd, env = process.env, timeoutMs = 120000 } = {}) {
  return supervise(spawn(command, { cwd, env, windowsHide: true, shell: true }), timeoutMs)
}
