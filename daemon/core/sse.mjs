// Minimal server sent events hub: the browser keeps one stream open and receives light events
// (pending approvals, resolved approvals, new system log entries, app state changes).
export class EventHub {
  constructor() {
    this.clients = new Set()
    this.nextId = 1
  }

  attach(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    const client = { id: this.nextId++, res }
    this.clients.add(client)
    this.send(client, 'hello', { at: new Date().toISOString(), clientId: client.id, clients: this.clients.size })
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        clearInterval(heartbeat)
      }
    }, 15000)
    heartbeat.unref?.()
    const close = () => {
      clearInterval(heartbeat)
      this.clients.delete(client)
    }
    req.on('close', close)
    req.on('error', close)
  }

  send(client, event, data) {
    try {
      client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    } catch {
      this.clients.delete(client)
    }
  }

  emit(event, data) {
    for (const client of [...this.clients]) this.send(client, event, data)
  }

  get size() {
    return this.clients.size
  }

  close() {
    for (const client of [...this.clients]) {
      try {
        client.res.end()
      } catch {
        /* already gone */
      }
    }
    this.clients.clear()
  }
}
