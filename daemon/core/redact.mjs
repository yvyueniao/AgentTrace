// Shared redaction for anything that leaves the daemon: logs, audit entries, custom action output.
const RULES = [
  [/\bsk-[A-Za-z0-9_-]{16,}/g, 'sk-***'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_***'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA***'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, 'xox-***'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***'],
  [/((?:api[_-]?key|token|secret|password|passwd|authorization)\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, '$1***'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '-----BEGIN PRIVATE KEY-----***'],
]

export function redact(text) {
  let out = String(text ?? '')
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement)
  return out
}

// A short, redacted, single line description of a value, safe to store in the audit ledger.
export function summarize(value, max = 300) {
  let text
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    text = String(value)
  }
  const clean = redact(text ?? '')
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}
