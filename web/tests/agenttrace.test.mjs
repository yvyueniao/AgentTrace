import { describe, expect, it } from 'vitest'
import { ApiError, createApiClient } from '../src/services/agenttrace-api.ts'
import { createDemoRepository } from '../src/mocks/agenttrace-demo.ts'
import {
  diskSegments,
  splitSize,
  typeLabel,
  aiPrompt,
  formatBytes,
  metricSamples,
} from '../src/features/apps/format.ts'
import { resolveAppState, summarizeApps } from '../src/features/apps/status.ts'
import {
  actionLabel,
  checkupTitle,
  daemonStateText,
  plainText,
  relativeTime,
  runResultText,
} from '../src/features/plain.ts'

const json = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
})

describe('demo repository', () => {
  it('ships fifteen fictional apps covering every form and state', async () => {
    const apps = await createDemoRepository().listApps()
    expect(apps).toHaveLength(15)
    expect([...new Set(apps.map((app) => app.type))].sort()).toEqual([
      'portable_exe',
      'script',
      'static_web',
      'web_service',
    ])
    expect(apps.find((app) => app.id === 'course-notes')?.status).toBe('error')
    expect(apps.find((app) => app.id === 'lab-charts')?.idle).toBe(true)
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
      repository.uninstall('lab-charts', { keepData: true, deleteExternalPaths: ['C:\\Windows'] }),
    ).rejects.toBeInstanceOf(ApiError)
    const receipt = await repository.uninstall('lab-charts', { keepData: true, deleteExternalPaths: [] })
    expect(receipt.steps.map((step) => step.step)).toEqual(['stop', 'backup', 'shortcut', 'recycle', 'externalPaths'])
    expect(receipt.backup?.totalBytes).toBeGreaterThan(0)
    expect((await repository.listApps()).some((app) => app.id === 'lab-charts')).toBe(false)
  })

  it('asks before moving a directory that still holds apps', async () => {
    const repository = createDemoRepository()
    await expect(repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps' })).rejects.toMatchObject({
      code: 'APPS_DIR_BUSY',
    })
    for (const app of await repository.listApps()) {
      if (app.running) await repository.stopApp(app.id)
    }
    await expect(repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps' })).rejects.toMatchObject({
      code: 'APPS_DIR_NOT_EMPTY',
    })
    const result = await repository.updateConfig({ appsDir: 'D:\\AgentTraceDemo\\apps', migrate: true })
    expect(result.migrated).toHaveLength(15)
    expect(result.config.appsDir).toBe('D:\\AgentTraceDemo\\apps')
  })
})

describe('overview, params and demo console', () => {
  it('derives one status and one summary everywhere', async () => {
    const apps = await createDemoRepository().listApps()
    const dict = apps.find((app) => app.id === 'offline-dict')
    expect(dict?.writeAlert).toBe(true)
    expect(resolveAppState(dict).kind).toBe('write-alert')
    expect(resolveAppState({ ...dict, writeAlert: false }).kind).toBe('external')
    const summary = summarizeApps(apps)
    expect(summary.total).toBe(15)
    expect(summary.running).toBe(9)
    expect(summary.attention).toBe(2)
    expect(summary.failed).toBe(1)
    expect(summary.writeAlert).toBe(1)
    expect(summary.diskBytes).toBeGreaterThan(0)
  })

  it('keeps secrets out of params and only reports whether one is configured', async () => {
    const repository = createDemoRepository()
    const payload = await repository.appParams('thesis-renamer')
    const secret = payload.params.find((param) => param.type === 'secret')
    expect(secret).toBeTruthy()
    expect(secret && 'value' in secret).toBe(false)
    expect(payload.secrets.apiKey).toBe(false)
    const updated = await repository.setParamSecret('thesis-renamer', 'apiKey', 'demo-plaintext-key')
    expect(updated.configured).toBe(true)
    expect((await repository.appParams('thesis-renamer')).secrets.apiKey).toBe(true)
    expect(JSON.stringify(await repository.appParams('thesis-renamer'))).not.toContain('demo-plaintext-key')
    await expect(
      repository.updateAppParams('thesis-renamer', [
        { key: 'apiKey', label: '服务密钥', type: 'secret', envKey: 'RENAMER_API_KEY', value: 'x' },
      ]),
    ).rejects.toMatchObject({ code: 'SECRET_VALUE_IN_MANIFEST' })
    expect((await repository.clearParamSecret('thesis-renamer', 'apiKey')).configured).toBe(false)
  })

  it('previews the command and runs once with temporary params without saving them', async () => {
    const repository = createDemoRepository()
    const before = await repository.appParams('thesis-renamer')
    const preview = await repository.previewLaunch('thesis-renamer', {
      outDir: 'D:\\论文\\已改名',
      batch: 300,
      dryRun: true,
      rule: '姓名-题目',
    })
    expect(preview.command).toContain('--batch 300')
    expect(preview.command).toContain('--dry-run')
    expect(preview.command).toContain('"D:\\论文\\已改名"')
    const result = await repository.runOnce('thesis-renamer', { params: { batch: 321 } })
    expect(result.output).toContain('321')
    expect((await repository.appParams('thesis-renamer')).params).toEqual(before.params)
    await expect(repository.runOnce('thesis-renamer', { params: { apiKey: 'x' } })).rejects.toMatchObject({
      code: 'SECRET_NOT_OVERRIDABLE',
    })
  })

  it('simulates an uninstall request and resets the whole sandbox', async () => {
    const repository = createDemoRepository()
    await repository.simulateEscalation()
    await repository.simulateUninstall()
    const pending = await repository.approvals()
    expect(pending).toHaveLength(2)
    expect(pending.some((approval) => approval.kind === 'uninstall')).toBe(true)
    await repository.resetDemo()
    expect(await repository.approvals()).toHaveLength(0)
    expect(await repository.listApps()).toHaveLength(15)
  })

  it('pages the ledger and filters several statuses at once', async () => {
    const repository = createDemoRepository()
    const first = await repository.systemLogs({ limit: 2 })
    const second = await repository.systemLogs({ limit: 2, offset: 2 })
    expect(second.offset).toBe(2)
    expect(second.total).toBe(first.total)
    expect(second.truncated).toBe(false)
    expect(second.entries.every((entry) => !first.entries.some((item) => item.id === entry.id))).toBe(true)
    const blocked = await repository.systemLogs({ status: ['denied', 'failed'], limit: 50 })
    expect(blocked.entries.length).toBeGreaterThan(0)
    expect(blocked.entries.every((entry) => entry.status === 'denied' || entry.status === 'failed')).toBe(true)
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
    const prompt = aiPrompt({ id: 'offline-dict', name: '离线学术词典' })
    expect(prompt.split('\n')).toHaveLength(2)
    expect(prompt).toContain('get_app_detail')
    expect(prompt).toContain('request_custom_action')
  })

  it('formats sizes the way a student reads them', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.5 MB')
    expect(formatBytes(1024 * 1024 * 612)).toBe('612 MB')
  })

  it('names the four software forms without jargon', () => {
    expect(typeLabel('web_service')).toBe('网页工具')
    expect(typeLabel('portable_exe')).toBe('便携软件')
    expect(resolveAppState({ status: 'stopped', mode: null, idle: false }).label).toBe('已关闭')
  })

  it('splits disk usage into the same three segments everywhere', () => {
    const segments = diskSegments({ programBytes: 30, dataBytes: 10, logBytes: 0 })
    expect(segments.map((segment) => segment.key)).toEqual(['program', 'data', 'logs'])
    expect(splitSize('128 MB')).toEqual({ value: '128', unit: 'MB' })
  })

  it('turns error codes and variable names into plain Chinese on the surface', () => {
    expect(plainText('listen EADDRINUSE: address already in use')).toBe(
      'listen 端口被别的软件占用了: address already in use',
    )
    expect(plainText('应用 demo 已在运行（pid 4321）')).toBe('软件 demo 已在运行（运行编号 4321）')
    expect(plainText('新的 appsDir 不能嵌套')).toBe('新的 软件存放目录 不能嵌套')
    expect(plainText(undefined)).toBe('')
  })

  it('gives checkup findings, ledger actions and run results plain wording', () => {
    expect(checkupTitle('孤儿进程')).toBe('有后台程序没关干净')
    expect(checkupTitle('没见过的标题')).toBe('没见过的标题')
    expect(actionLabel('app.start')).toBe('启动')
    expect(actionLabel('control_app')).toBe('启停软件')
    expect(actionLabel('never_seen')).toBe('其他操作')
    expect(runResultText('报表', { exitCode: 0, error: null, timedOut: false })).toBe('「报表」运行完成')
    expect(runResultText('报表', { exitCode: 3, error: null, timedOut: false })).toBe(
      '「报表」运行结束了，但没有正常完成',
    )
    expect(runResultText('报表', { exitCode: null, error: 'spawn ENOENT', timedOut: false })).toContain(
      '找不到这个程序',
    )
  })

  it('says when the last check happened and reports the background service honestly', () => {
    const now = Date.parse('2026-12-18T10:00:00Z')
    expect(relativeTime(new Date(now - 30000).toISOString(), now)).toBe('刚刚检查过')
    expect(relativeTime(new Date(now - 5 * 60000).toISOString(), now)).toBe('5 分钟前检查')
    expect(relativeTime(new Date(now - 3 * 3600000).toISOString(), now)).toBe('3 小时前检查')
    expect(relativeTime(null, now)).toBe('还没有检查过')
    expect(daemonStateText(null)).toBe('还没连上后台服务')
    expect(daemonStateText({ pid: 1, node: 'v22', uptimeSec: 120 })).toBe('后台服务已运行 2 分钟')
  })
})

describe('demo install draft', () => {
  it('ships one fictional pending draft and refuses unknown draft ids', async () => {
    const repository = createDemoRepository()
    const drafts = await repository.installDrafts()
    expect(drafts).toHaveLength(1)
    expect(drafts[0].draftId).toBe('demo-sample')
    expect(drafts[0].status).toBe('pending')
    const secretParams = drafts[0].plan.params.filter((item) => item.type === 'secret')
    expect(secretParams.length).toBeGreaterThan(0)
    for (const item of secretParams) expect('value' in item).toBe(false)
    expect(
      JSON.stringify(drafts[0]).replaceAll('"type":"secret"', '').replaceAll('"configuredSecrets"', '"configuredKeys"'),
    ).not.toMatch(/token|password|secret/i)
    await expect(repository.installDraft('nope')).rejects.toMatchObject({ code: 'DRAFT_NOT_FOUND', status: 404 })
  })

  it('keeps edits in memory and refuses a data directory inside the cage or an empty one', async () => {
    const repository = createDemoRepository()
    const edited = await repository.updateInstallDraft('demo-sample', {
      name: '论文改名器',
      description: '改个名字',
      icon: { kind: 'builtin', name: 'pen', base: 'orange' },
    })
    expect(edited.plan.name).toBe('论文改名器')
    expect(edited.icon).toEqual({ kind: 'builtin', name: 'pen', base: 'orange' })
    await expect(
      repository.updateInstallDraft('demo-sample', { dataDir: { mode: 'custom', path: '  ' } }),
    ).rejects.toMatchObject({ code: 'DATA_DIR_INVALID' })
    const cage = edited.targets.cage
    await expect(
      repository.updateInstallDraft('demo-sample', { dataDir: { mode: 'custom', path: cage + '\\data' } }),
    ).rejects.toMatchObject({ code: 'DATA_DIR_INSIDE_CAGE' })
    const custom = await repository.updateInstallDraft('demo-sample', {
      dataDir: { mode: 'custom', path: 'D:\\DemoData\\papers' },
    })
    expect(custom.dataDir.mode).toBe('custom')
    expect(custom.targets.dataDir).toBe('D:\\DemoData\\papers')
    expect(await repository.installDraft('demo-sample')).toMatchObject({ dataDir: { mode: 'custom' } })
  })

  it('finishes a confirmed draft at once with handover paths and a sandbox app', async () => {
    const repository = createDemoRepository()
    await repository.updateInstallDraft('demo-sample', {
      dataDir: { mode: 'custom', path: 'D:\\DemoData\\papers' },
      paramValues: { model: 'deepseek-chat', concurrency: 4, autoIndex: false },
    })
    await expect(
      repository.updateInstallDraft('demo-sample', { paramValues: { llmKey: 'plain-secret' } }),
    ).rejects.toMatchObject({ code: 'SECRET_NOT_OVERRIDABLE' })
    const staged = await repository.setDraftSecret?.('demo-sample', 'llmKey', 'sk-demo-value')
    expect(staged?.configured).toBe(true)
    await expect(repository.confirmInstallDraft('demo-sample')).rejects.toMatchObject({ code: 'RISK_NOT_ACCEPTED' })
    const installed = await repository.confirmInstallDraft('demo-sample', { acceptRisk: true })
    expect(installed.status).toBe('installed')
    expect(installed.progress.phase).toBe('done')
    expect(installed.result?.handover.dataDir).toBe('D:\\DemoData\\papers')
    expect(installed.result?.handover.logFile).toContain('install.log')
    const app = (await repository.listApps()).find((item) => item.id === installed.result?.appId)
    expect(app?.dataDir).toEqual({ custom: true, path: 'D:\\DemoData\\papers', exists: true, bytes: 12582912 })
    expect(app?.disk.customDataDir?.path).toBe('D:\\DemoData\\papers')
    const installedParams = await repository.appParams(installed.result?.appId ?? '')
    expect(installedParams.params).toHaveLength(4)
    expect(installedParams.params.find((item) => item.key === 'model')?.value).toBe('deepseek-chat')
    expect(installedParams.params.find((item) => item.key === 'concurrency')?.value).toBe(4)
    expect(installedParams.params.find((item) => item.key === 'autoIndex')?.value).toBe(false)
    expect(installedParams.secrets.llmKey).toBe(false)
    const receipt = await repository.uninstall(installed.result?.appId ?? '', {
      keepData: true,
      deleteExternalPaths: [],
    })
    const step = receipt.steps.find((item) => item.step === 'customDataDir')
    expect(step).toMatchObject({ path: 'D:\\DemoData\\papers', kept: true })
    await expect(repository.updateInstallDraft('demo-sample', { name: '再改' })).rejects.toMatchObject({
      code: 'DRAFT_NOT_PENDING',
    })
  })

  it('simulates mcp and skill client selection in demo mode', async () => {
    const repository = createDemoRepository()
    const mcpBefore = await repository.mcpTargets?.()
    expect(mcpBefore?.targets.length).toBeGreaterThanOrEqual(6)
    const mcpAfter = await repository.installMcp?.(['claude-desktop'])
    expect(mcpAfter?.targets.find((item) => item.id === 'claude-desktop')?.upToDate).toBe(true)
    const skillBefore = await repository.skillStatus?.()
    expect(skillBefore?.targets.length).toBeGreaterThanOrEqual(6)
    const skillAfter = await repository.installSkill?.(['antigravity'])
    expect(skillAfter?.targets.find((item) => item.id === 'antigravity')?.upToDate).toBe(true)
  })

  it('cancels once and never uploads icons in the demo sandbox', async () => {
    const repository = createDemoRepository()
    const cancelled = await repository.cancelInstallDraft('demo-sample')
    expect(cancelled.status).toBe('cancelled')
    await expect(repository.confirmInstallDraft('demo-sample')).rejects.toMatchObject({ code: 'DRAFT_NOT_PENDING' })
    await expect(repository.uploadDraftIcon('demo-sample', new File([], 'a.png'))).rejects.toMatchObject({
      code: 'DEMO_ONLY',
    })
    await expect(repository.clearDraftIcon('demo-sample')).rejects.toMatchObject({ code: 'DEMO_ONLY' })
    expect(repository.iconUrl({ kind: 'draft', id: 'demo-sample' })).toBeNull()
    expect(repository.iconUrl({ kind: 'app', id: 'paper-renamer' })).toBeNull()
  })
})
