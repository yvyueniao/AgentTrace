import { describe, expect, it } from 'vitest'
import { ApiError, createApiClient } from '../src/services/agenttrace-api.ts'
import { createDemoRepository } from '../src/mocks/agenttrace-demo.ts'
import { aiPrompt, formatBytes, metricSamples } from '../src/features/apps/format.ts'

const json = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
})

describe('demo repository', () => {
  it('ships four fictional apps covering every form and state', async () => {
    const apps = await createDemoRepository().listApps()
    expect(apps.map((app) => app.type).sort()).toEqual(['portable_exe', 'script', 'static_web', 'web_service'])
    expect(apps.find((app) => app.id === 'course-notes')?.status).toBe('error')
    expect(apps.find((app) => app.id === 'club-signup')?.idle).toBe(true)
    expect(apps.find((app) => app.id === 'thesis-renamer')?.status).toBe('running')
    const dict = apps.find((app) => app.id === 'offline-dict')
    expect(dict?.mode).toBe('external')
    expect(dict?.status).toBe('running')
    for (const app of apps) {
      expect(app.id).not.toMatch(/13303|Users\\(?!DemoUser)/)
      expect(JSON.stringify(app)).not.toMatch(/token|password|secret/i)
    }
  })

  it('keeps every chart window usable: increasing times and equal-length series', async () => {
    const repository = createDemoRepository()
    for (const id of ['course-notes', 'offline-dict', 'thesis-renamer']) {
      const detail = await repository.appDetail(id, { hours: 24 })
      for (const hours of [1, 24]) {
        const samples = metricSamples(detail.metrics, hours, {
          mem: (point) => point.memMB,
          write: (point) => point.writeMBpm,
        })
        expect(samples.times.length).toBeGreaterThan(0)
        expect(samples.values.mem).toHaveLength(samples.times.length)
        expect(samples.values.write).toHaveLength(samples.times.length)
        for (let index = 1; index < samples.times.length; index += 1) {
          expect(samples.times[index]).toBeGreaterThan(samples.times[index - 1])
        }
      }
    }
  })

  it('groups the checkup into the four plain categories', async () => {
    const result = await createDemoRepository().checkup()
    expect(Object.keys(result.counts).sort()).toEqual(['disk', 'idle', 'port', 'runaway'])
    const port = result.items.find((item) => item.category === 'port')
    expect(port?.actions).toEqual([])
    expect(port?.hint).toBeTruthy()
    expect(result.items.some((item) => item.actions.includes('stop'))).toBe(true)
  })

  it('pushes a pending approval and lands the decision in the ledger', async () => {
    const repository = createDemoRepository()
    const events = []
    const stop = repository.subscribe((event) => events.push(event))
    await repository.simulateEscalation()
    const pending = await repository.approvals()
    expect(pending).toHaveLength(1)
    expect(events.some((event) => event.type === 'pending_approval')).toBe(true)
    const resolved = await repository.decide(pending[0].id, 'approve')
    expect(resolved.decision).toBe('approve')
    expect(await repository.approvals()).toHaveLength(0)
    const ledger = await repository.systemLogs({ category: 'escalation', limit: 50 })
    expect(ledger.entries.some((entry) => entry.action === 'approval.approve')).toBe(true)
    expect(ledger.entries.some((entry) => entry.action === 'custom_action.executed')).toBe(true)
    stop()
  })

  it('rejects an unknown approval id', async () => {
    await expect(createDemoRepository().decide('missing', 'reject')).rejects.toBeInstanceOf(ApiError)
  })

  it('uninstalls with a three-step receipt and refuses undeclared paths', async () => {
    const repository = createDemoRepository()
    await expect(
      repository.uninstall('club-signup', { keepData: true, deleteExternalPaths: ['C:\\Windows'] }),
    ).rejects.toBeInstanceOf(ApiError)
    const receipt = await repository.uninstall('club-signup', { keepData: true, deleteExternalPaths: [] })
    expect(receipt.steps.map((step) => step.step)).toEqual(['stop', 'backup', 'shortcut', 'recycle', 'externalPaths'])
    expect(receipt.backup?.totalBytes).toBeGreaterThan(0)
    expect((await repository.listApps()).some((app) => app.id === 'club-signup')).toBe(false)
  })

  it('asks before moving a directory that still holds apps', async () => {
    const repository = createDemoRepository()
    await expect(repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps' })).rejects.toMatchObject({
      code: 'APPS_DIR_BUSY',
    })
    await repository.stopApp('thesis-renamer')
    await repository.stopApp('offline-dict')
    await expect(repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps' })).rejects.toMatchObject({
      code: 'APPS_DIR_NOT_EMPTY',
    })
    const result = await repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps', migrate: true })
    expect(result.migrated).toHaveLength(4)
    expect(result.config.appsDir).toBe('D:\\AgentTraceDemo\\apps')
  })
})

describe('api client', () => {
  it('unwraps the envelope and keeps the backend reason on failure', async () => {
    const call = createApiClient('http://127.0.0.1:4399', async (url) =>
      String(url).endsWith('/api/health')
        ? json({ ok: true, data: { service: 'agenttrace' } })
        : json({ ok: false, error: { code: 'POLICY_DENIED', message: '操作被策略拦截' } }, 403),
    )
    expect(await call('/api/health')).toEqual({ service: 'agenttrace' })
    await expect(call('/api/apps')).rejects.toMatchObject({ code: 'POLICY_DENIED', message: '操作被策略拦截' })
  })

  it('reports a connection failure instead of leaking a raw error', async () => {
    const call = createApiClient('http://127.0.0.1:4399', async () => {
      throw new TypeError('fetch failed')
    })
    await expect(call('/api/health')).rejects.toMatchObject({ code: 'NETWORK' })
  })
})

describe('plain-language helpers', () => {
  it('copies exactly two lines of prompt', () => {
    const prompt = aiPrompt({ id: 'offline-dict', name: '离线词典查询器' })
    expect(prompt.split('\n')).toHaveLength(2)
    expect(prompt).toContain('get_app_detail')
    expect(prompt).toContain('request_custom_action')
  })

  it('formats sizes the way a student reads them', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.5 MB')
    expect(formatBytes(1024 * 1024 * 612)).toBe('612 MB')
  })
})
