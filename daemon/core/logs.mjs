import fs from 'node:fs'
import path from 'node:path'

// Append synchronously so a rotation can never race an unfinished async flush.
export class LogWriter {
  constructor(file, maxBytes) {
    this.file = file
    this.maxBytes = maxBytes
    this.size = 0
    this.rotations = 0
    try {
      this.size = fs.statSync(file).size
    } catch {
      this.size = 0
    }
  }

  write(chunk) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    if (this.size + buffer.length > this.maxBytes) this.rotate()
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.appendFileSync(this.file, buffer)
    this.size += buffer.length
  }

  // Keep a bounded history: the current file becomes .1, older generations shift down and the oldest is dropped.
  rotate() {
    const generations = LOG_GENERATIONS
    fs.rmSync(`${this.file}.${generations}`, { force: true })
    for (let index = generations - 1; index >= 1; index -= 1) {
      const from = `${this.file}.${index}`
      if (!fs.existsSync(from)) continue
      try {
        fs.renameSync(from, `${this.file}.${index + 1}`)
      } catch {
        /* a locked archive is skipped rather than failing the app */
      }
    }
    try {
      fs.renameSync(this.file, `${this.file}.1`)
    } catch {
      /* nothing to rotate yet */
    }
    this.size = 0
    this.rotations += 1
  }
}

export const LOG_GENERATIONS = 3

// Newest first: current file, then .1, .2, .3 when they exist.
export function logFiles(file) {
  const files = [file]
  for (let index = 1; index <= LOG_GENERATIONS; index += 1) {
    const candidate = `${file}.${index}`
    if (fs.existsSync(candidate)) files.push(candidate)
  }
  return files
}

export class LogManager {
  constructor(maxBytes) {
    this.maxBytes = maxBytes
    this.writers = new Map()
  }

  append(id, file, chunk) {
    let writer = this.writers.get(id)
    if (!writer) {
      writer = new LogWriter(file, this.maxBytes)
      this.writers.set(id, writer)
    }
    writer.write(chunk)
  }

  drop(id) {
    this.writers.delete(id)
  }
}

export function tailFile(file, maxLines = 200) {
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    return []
  }
  const chunk = Math.min(stat.size, 512 * 1024)
  if (chunk === 0) return []
  const descriptor = fs.openSync(file, 'r')
  const buffer = Buffer.alloc(chunk)
  fs.readSync(descriptor, buffer, 0, chunk, stat.size - chunk)
  fs.closeSync(descriptor)
  const lines = buffer.toString('utf8').split(/\r?\n/)
  if (chunk < stat.size) lines.shift()
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  return lines.slice(-maxLines)
}
