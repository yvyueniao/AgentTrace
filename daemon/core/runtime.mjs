import { readJson, writeJsonAtomic } from './fsx.mjs'

// Volatile state only: pids, ports, timestamps. The manifest stays the source of truth for everything else.
export class RuntimeStore {
  constructor(file) {
    this.file = file
    this.data = { version: 1, apps: {} }
    const raw = readJson(file)
    if (raw && typeof raw === 'object' && raw.apps && typeof raw.apps === 'object') {
      this.data = { version: 1, apps: raw.apps }
    }
  }

  get(id) {
    return this.data.apps[id] ?? null
  }

  set(id, patch) {
    const next = { ...(this.data.apps[id] ?? {}), ...patch }
    this.data.apps[id] = next
    this.flush()
    return next
  }

  remove(id) {
    if (!(id in this.data.apps)) return
    delete this.data.apps[id]
    this.flush()
  }

  flush() {
    writeJsonAtomic(this.file, this.data)
  }
}
