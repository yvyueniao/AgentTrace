import fs from 'node:fs'
import path from 'node:path'
import { summarize } from './redact.mjs'

export const LOG_CATEGORIES = ['system', 'mcp', 'escalation']
const MAX_READ_BYTES = 8 * 1024 * 1024

// Append only ledger of what the platform itself did (audit.jsonl).
// It is deliberately separate from each app's own logs/runtime.log.
export class SystemLog {
  constructor(file) {
    this.file = file
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.onAppend = null
  }

  append(entry) {
    const record = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toISOString(),
      category: LOG_CATEGORIES.includes(entry.category) ? entry.category : 'system',
      action: String(entry.action ?? 'unknown'),
      appId: entry.appId ?? null,
      status: entry.status ?? 'ok',
      actor: entry.actor ?? 'system',
      summary: summarize(entry.summary ?? '', 400),
      detail: entry.detail === undefined || entry.detail === null ? null : summarize(entry.detail, 1200),
      durationMs: Number.isFinite(entry.durationMs) ? entry.durationMs : null,
    }
    try {
      fs.appendFileSync(this.file, `${JSON.stringify(record)}\n`, 'utf8')
    } catch (error) {
      console.error('[agenttrace] 写系统日志失败：', error.message)
    }
    this.onAppend?.(record)
    return record
  }

  // Newest first. Only the tail of the file is read so a long history cannot stall the UI.
  query({ category, appId, status, limit = 100 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 100, 1), 1000)
    let text = ''
    try {
      const stat = fs.statSync(this.file)
      const start = Math.max(0, stat.size - MAX_READ_BYTES)
      const buffer = Buffer.alloc(stat.size - start)
      const fd = fs.openSync(this.file, 'r')
      fs.readSync(fd, buffer, 0, buffer.length, start)
      fs.closeSync(fd)
      text = buffer.toString('utf8')
    } catch {
      return { file: this.file, total: 0, entries: [] }
    }
    const entries = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      let record
      try {
        record = JSON.parse(line)
      } catch {
        continue
      }
      if (category && record.category !== category) continue
      if (appId && record.appId !== appId) continue
      if (status && record.status !== status) continue
      entries.push(record)
    }
    entries.reverse()
    return { file: this.file, total: entries.length, entries: entries.slice(0, max) }
  }
}
