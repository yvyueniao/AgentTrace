import type { DemoRole } from '../domain/access'

export function readConfig(env: { name?: string; role?: string }) {
  const role: DemoRole = env.role === undefined || env.role === 'editor' ? 'editor' : 'viewer'
  return Object.freeze({
    name: env.name?.trim() || 'AgentTrace',
    role,
    badge: '底座基线',
  })
}

export function preferencePrefix(name?: string) {
  const app = readConfig({ name }).name
  return app === readConfig({}).name ? 'agenttrace.' : 'agenttrace.app.' + encodeURIComponent(app) + ':'
}
