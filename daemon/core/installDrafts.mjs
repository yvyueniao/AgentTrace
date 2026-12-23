import fs from 'node:fs'
import path from 'node:path'
import {
  assertSafeSvg,
  iconFileFor,
  iconMimeFor,
  MAX_ICON_BYTES,
  sniffIcon,
  SUPPORTED_ICON_MIMES,
  validateIconSpec,
} from './appIcons.mjs'
import { AppError } from './errors.mjs'
import { readJson, writeJsonAtomic } from './fsx.mjs'
import { detectLaunchFor, finalize, installDeps, normalizeSource, preflight, rollback, scaffold } from './installer.mjs'
import { openBrowser } from './launch.mjs'
import { shortcutFile } from './lifecycle.mjs'
import { envFileFor, normalizeParams, readEnvFile, removeEnvKey, validateParamValues, writeEnvKey } from './params.mjs'
import { APP_TYPES } from './paths.mjs'
import { normalizeDataDir, pathsOverlap, scanSensitive, validateManifestOverride } from './registry.mjs'
import { COPY_SKIP_DIRS, resolveContentRoot } from './source.mjs'

// 装机草稿：AI 只能提草稿和读取结果，确认 / 编辑 / 上传图标只能由本人在界面里完成。
// 草稿只写 <root>/install-drafts/，用户确认前绝不触碰 appsDir。
const DRAFT_ID = /^draft-[a-z0-9]{6,12}-[a-z0-9]{4}$/
const DRAFT_TTL_MS = 30 * 60 * 1000
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const SUPPORTED_VIA = ['env', 'arg', 'none']
const ICON_FILE = /^icon\.(png|jpg|svg|ico)$/
const activeInstalls = new Set()
const draftQueues = new Map()

function withDraftLock(draftId, fn) {
  const prev = draftQueues.get(draftId) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const tail = next.then(
    () => {
      if (draftQueues.get(draftId) === tail) draftQueues.delete(draftId)
    },
    () => {
      if (draftQueues.get(draftId) === tail) draftQueues.delete(draftId)
    },
  )
  draftQueues.set(draftId, tail)
  return next
}

function draftsDir(ctx) {
  return path.join(ctx.config.root, 'install-drafts')
}

function draftFile(ctx, draftId) {
  return path.join(draftsDir(ctx), `${draftId}.json`)
}

function stageDir(ctx, draftId) {
  return path.join(draftsDir(ctx), draftId)
}

function draftEnvFile(ctx, draftId) {
  return path.join(stageDir(ctx, draftId), '.env')
}

function computeConfiguredSecrets(ctx, draft) {
  const params = Array.isArray(draft?.plan?.params) ? draft.plan.params : []
  const secrets = params.filter((item) => item.type === 'secret')
  if (secrets.length === 0) return {}
  const stored = readEnvFile(draftEnvFile(ctx, draft.draftId))
  return Object.fromEntries(
    secrets.map((item) => [item.key, typeof stored.get(item.envKey) === 'string' && stored.get(item.envKey) !== '']),
  )
}

function decorateDraft(ctx, draft) {
  if (!draft || typeof draft !== 'object') return draft
  return { ...draft, configuredSecrets: computeConfiguredSecrets(ctx, draft) }
}

function audit(ctx, { action, draftId, appId = null, actor = 'system', status = 'ok', summary, detail, startedAt }) {
  ctx.systemLog?.append({
    category: 'system',
    action,
    appId,
    status,
    actor,
    summary,
    detail: { draftId, ...(detail ?? {}) },
    durationMs: startedAt ? Date.now() - startedAt : null,
  })
}

function emitDraft(ctx, action, draft) {
  ctx.events?.emit('install_draft', {
    action,
    draftId: draft.draftId,
    name: draft.plan?.name ?? '',
    status: draft.status,
    wizardUrl: draft.wizardUrl,
    at: new Date().toISOString(),
  })
}

function emitProgress(ctx, draft, phase, message, at) {
  ctx.events?.emit('install_progress', {
    draftId: draft.draftId,
    appId: draft.plan?.id ?? null,
    phase,
    message,
    at,
  })
}

function removeStageDir(ctx, draftId) {
  try {
    fs.rmSync(stageDir(ctx, draftId), { recursive: true, force: true })
  } catch {
    /* 暂存目录不存在或被占用时忽略 */
  }
}

function newDraftId(ctx) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const stamp = Date.now().toString(36).slice(0, 12)
    const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0')
    const id = `draft-${stamp}-${rand}`
    if (DRAFT_ID.test(id) && !fs.existsSync(draftFile(ctx, id))) return id
  }
  throw new AppError('DRAFT_ID_FAILED', '生成装机草稿编号失败，请重试', 500)
}

function saveDraft(ctx, draft) {
  const clean = { ...draft }
  delete clean.configuredSecrets
  writeJsonAtomic(draftFile(ctx, clean.draftId), clean)
  return clean
}

function expireIfNeeded(ctx, draft) {
  if (!draft || draft.status !== 'pending') return draft
  const expiresAt = Date.parse(draft.expiresAt)
  if (Number.isFinite(expiresAt) && Date.now() <= expiresAt) return draft
  const at = new Date().toISOString()
  draft.status = 'expired'
  draft.updatedAt = at
  draft.progress = { phase: 'idle', message: '草稿超过 30 分钟未确认，已自动过期', at }
  removeStageDir(ctx, draft.draftId)
  saveDraft(ctx, draft)
  emitDraft(ctx, 'expired', draft)
  return draft
}

function loadDraft(ctx, draftId) {
  let draft = null
  if (typeof draftId === 'string' && DRAFT_ID.test(draftId)) {
    try {
      draft = readJson(draftFile(ctx, draftId))
    } catch {
      draft = null
    }
  }
  if (!draft || typeof draft !== 'object' || draft.draftId !== draftId) {
    throw new AppError('DRAFT_NOT_FOUND', `未找到装机草稿：${draftId ?? ''}`, 404)
  }
  return expireIfNeeded(ctx, draft)
}

function listDrafts(ctx) {
  let entries = []
  try {
    entries = fs.readdirSync(draftsDir(ctx), { withFileTypes: true })
  } catch {
    return []
  }
  const drafts = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const draftId = entry.name.slice(0, -5)
    if (!DRAFT_ID.test(draftId)) continue
    try {
      const draft = readJson(path.join(draftsDir(ctx), entry.name))
      if (!draft || draft.draftId !== draftId) continue
      drafts.push(expireIfNeeded(ctx, draft))
    } catch {
      /* 跳过损坏的草稿文件 */
    }
  }
  drafts.sort((a, b) => {
    const ap = a.status === 'pending' ? 0 : 1
    const bp = b.status === 'pending' ? 0 : 1
    if (ap !== bp) return ap - bp
    return String(b.createdAt).localeCompare(String(a.createdAt))
  })
  return drafts
}

export function requirePendingDraft(ctx, draftId) {
  const draft = loadDraft(ctx, draftId)
  if (draft.status !== 'pending') {
    throw new AppError('DRAFT_NOT_PENDING', '这张装机草稿已经不在待确认状态', 409)
  }
  return draft
}

function normalizeWiringArg(input) {
  let tokens
  if (typeof input === 'string') {
    const trimmed = input.trim()
    tokens = trimmed === '' ? [] : trimmed.split(/\s+/)
  } else if (Array.isArray(input)) {
    tokens = input.filter((item) => typeof item === 'string' && item.trim() !== '')
  } else {
    tokens = []
  }
  if (tokens.length === 0) throw new AppError('DATA_DIR_NOT_WIRED', 'via=arg 时必须给出含 ${DATA} 的启动参数 wiring.arg', 400)
  if (!tokens.some((token) => token.includes('${DATA}'))) {
    throw new AppError('DATA_DIR_NOT_WIRED', 'wiring.arg 至少有一个参数要包含 ${DATA}', 400)
  }
  if (tokens.some((token) => token.length > 200)) {
    throw new AppError('DATA_DIR_NOT_WIRED', 'wiring.arg 的每个参数不能超过 200 个字符', 400)
  }
  return tokens
}

function normalizePlan(ctx, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('INVALID_PLAN', '缺少装机方案 plan', 400)
  const id = typeof input.id === 'string' ? input.id.trim() : ''
  ctx.registry.assertId(id)
  const type = input.type
  if (!APP_TYPES.includes(type)) {
    throw new AppError('UNSUPPORTED_FORM', `AgentTrace 只托管 4 类轻量 PC 形态（${APP_TYPES.join(' / ')}）`, 400)
  }
  const name = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim().slice(0, 80) : id
  const description = typeof input.description === 'string' ? input.description.trim().slice(0, 500) : ''
  const usageHint = typeof input.usageHint === 'string' ? input.usageHint.trim().slice(0, 240) : ''
  const source = normalizeSource(input.source)
  const envKeyNames = Array.isArray(input.envKeyNames)
    ? input.envKeyNames.map((key) => String(key ?? '').trim()).filter(Boolean)
    : []
  for (const key of envKeyNames) {
    if (!ENV_NAME.test(key)) throw new AppError('INVALID_MANIFEST', `envKeyNames 只能登记环境变量键名：${key}`, 400)
  }
  const stringList = (value) =>
    Array.isArray(value) ? value.map((item) => String(item ?? '')).filter((item) => item.trim() !== '') : []
  const requirements =
    input.requirements && typeof input.requirements === 'object' && !Array.isArray(input.requirements) ? input.requirements : {}
  const rawManifest =
    input.manifest && typeof input.manifest === 'object' && !Array.isArray(input.manifest) ? input.manifest : {}
  const manifest = Object.keys(rawManifest).length > 0 ? validateManifestOverride(rawManifest, type) : {}
  const verifyTimeoutMs = Number(input.verifyTimeoutMs)
  const params = input.params !== undefined ? normalizeParams(input.params, type) : []
  const plan = {
    id,
    type,
    name,
    description,
    usageHint,
    source,
    port: type === 'web_service' && Number.isInteger(Number(input.port)) && Number(input.port) > 0 ? Number(input.port) : null,
    requirements,
    shortcut: input.shortcut === true,
    envKeyNames,
    params,
    manifest,
    dataPaths: stringList(input.dataPaths),
    outputPaths: stringList(input.outputPaths),
    externalPaths: stringList(input.externalPaths),
    verifyTimeoutMs: Number.isFinite(verifyTimeoutMs) && verifyTimeoutMs > 0 ? verifyTimeoutMs : 30000,
  }
  scanSensitive(plan, 'plan')
  return plan
}

function normalizeDraftDataDir(ctx, plan, input) {
  const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const mode = payload.mode === undefined || payload.mode === 'default' ? 'default' : payload.mode === 'custom' ? 'custom' : null
  if (!mode) throw new AppError('DATA_DIR_INVALID', 'dataDir.mode 只能是 default 或 custom', 400)
  const rawSupport = payload.support && typeof payload.support === 'object' && !Array.isArray(payload.support) ? payload.support : {}
  const supported = rawSupport.supported === true
  const via = supported && SUPPORTED_VIA.includes(rawSupport.via) ? rawSupport.via : 'none'
  const evidence = typeof rawSupport.evidence === 'string' ? rawSupport.evidence.trim().slice(0, 300) : ''
  const rawWiring = payload.wiring && typeof payload.wiring === 'object' && !Array.isArray(payload.wiring) ? payload.wiring : {}
  let envKey = null
  let arg = null
  if (supported && via === 'env') {
    const candidate = typeof rawWiring.envKey === 'string' ? rawWiring.envKey.trim() : ''
    if (!ENV_NAME.test(candidate)) throw new AppError('DATA_DIR_NOT_WIRED', 'via=env 时必须给出合法的环境变量名 wiring.envKey', 400)
    envKey = candidate
  } else if (supported && via === 'arg') {
    arg = normalizeWiringArg(rawWiring.arg)
  }
  const support = { supported, via, evidence }
  const wiring = { envKey, arg }
  const cageData = path.join(ctx.config.appsDir, plan.id, 'data')
  if (mode === 'custom') {
    if (!supported) {
      throw new AppError('DATA_DIR_UNSUPPORTED', '这个软件没有提供可用的数据目录外迁方式，不能选择自定义数据目录', 400)
    }
    const rawPath = typeof payload.path === 'string' && payload.path.trim() !== '' ? payload.path.trim() : null
    if (!rawPath) throw new AppError('DATA_DIR_INVALID', '自定义数据目录必须给出绝对路径', 400)
    return { mode, path: normalizeDataDir(rawPath, ctx.config), support, wiring }
  }
  return { mode: 'default', path: cageData, support, wiring }
}

function normalizeDraftIcon(input) {
  if (input === null || input === undefined) return null
  const spec = validateIconSpec(input)
  if (spec.kind !== 'builtin') throw new AppError('INVALID_ICON', '自定义图标只能通过上传接口设置', 400)
  return spec
}

function computeTargets(ctx, plan, dataDirPath) {
  const cage = path.join(ctx.config.appsDir, plan.id)
  return {
    cage,
    appDir: path.join(cage, 'app'),
    dataDir: dataDirPath ?? path.join(cage, 'data'),
    outputsDir: path.join(cage, 'outputs'),
    logsDir: path.join(cage, 'logs'),
    manifest: path.join(cage, 'agenttrace.app.json'),
    shortcut: plan.shortcut === true ? shortcutFile(ctx.config, { name: plan.name }) : null,
  }
}

function dependencyPreviewFor(ctx, plan) {
  if (!['web_service', 'script'].includes(plan.type)) {
    return { available: true, plans: [] }
  }
  if (plan.source.kind !== 'local') {
    return {
      available: false,
      reason: '压缩包/仓库要解包后才能确定依赖命令，安装时会重新扫描并写进安装日志',
      plans: [],
    }
  }
  const cageApp = path.join(ctx.config.appsDir, plan.id, 'app')
  const root = resolveContentRoot(plan.source.path)
  const rel = path.relative(plan.source.path, root)
  const cwd = rel && !rel.startsWith('..') ? path.join(cageApp, rel) : cageApp
  const plans = []
  if (fs.existsSync(path.join(root, 'package.json'))) {
    plans.push({ kind: 'npm', command: 'npm install --no-audit --no-fund', cwd })
  }
  if (fs.existsSync(path.join(root, 'requirements.txt'))) {
    plans.push({ kind: 'pip', command: 'pip install -r requirements.txt', cwd })
  }
  return { available: true, plans }
}

function summarizePreflight(result) {
  const port = result.port && typeof result.port === 'object' ? result.port.port : null
  return {
    ok: result.ok === true,
    environment: result.environment ?? {},
    security: result.security ?? {
      level: 'unknown',
      findings: [],
      findingCount: 0,
      scannedFiles: 0,
      truncated: false,
      blocked: false,
    },
    port: Number.isInteger(port) ? port : null,
    requiresUserConsent: result.requiresUserConsent === true,
    blockers: Array.isArray(result.blockers) ? result.blockers : [],
    warnings: Array.isArray(result.warnings) ? result.warnings : [],
  }
}

async function createDraft(ctx, body, actor) {
  const startedAt = Date.now()
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const plan = normalizePlan(ctx, payload.plan)
  if (ctx.registry.exists(plan.id) || fs.existsSync(ctx.registry.cageDir(plan.id))) {
    throw new AppError('APP_EXISTS', `应用 ${plan.id} 已存在或目录已被占用，不能重复安装`, 409)
  }
  if (activeInstalls.has(plan.id)) {
    throw new AppError('DRAFT_EXISTS', `应用 ${plan.id} 正在安装中，请等待完成`, 409)
  }
  const existing = listDrafts(ctx)
  if (existing.some((item) => ['pending', 'installing'].includes(item.status) && item.plan?.id === plan.id)) {
    throw new AppError('DRAFT_EXISTS', `应用 ${plan.id} 已经有一张待确认的装机草稿，请先在向导里确认或取消`, 409)
  }
  const dataDir = normalizeDraftDataDir(ctx, plan, payload.dataDir)
  if (dataDir.mode === 'custom') {
    for (const extPath of plan.externalPaths) {
      if (pathsOverlap(dataDir.path, extPath)) {
        throw new AppError('EXTERNAL_PATH_CONFLICTS_DATA_DIR', `外部清理路径与受保护的数据目录重叠，已拒绝：${extPath}`, 400)
      }
    }
  }
  const icon = normalizeDraftIcon(payload.icon)
  const result = await preflight(ctx, {
    type: plan.type,
    source: plan.source,
    port: plan.port ?? undefined,
    requirements: plan.requirements,
  })
  if (result.rejected?.code === 'UNSUPPORTED_FORM') throw new AppError('UNSUPPORTED_FORM', result.rejected.message, 400)
  if (result.ok !== true) {
    throw new AppError('PREFLIGHT_BLOCKED', `环境预检未通过：${(result.blockers ?? []).join('；') || '存在阻断项'}`, 422, {
      blockers: result.blockers ?? [],
      warnings: result.warnings ?? [],
      environment: result.environment ?? {},
    })
  }
  const preflightSummary = summarizePreflight(result)
  plan.port = plan.type === 'web_service' ? (preflightSummary.port ?? plan.port) : null
  const draftId = newDraftId(ctx)
  const now = new Date()
  const at = now.toISOString()
  const draft = {
    schemaVersion: 1,
    draftId,
    status: 'pending',
    createdAt: at,
    updatedAt: at,
    expiresAt: new Date(now.getTime() + DRAFT_TTL_MS).toISOString(),
    createdBy: actor === 'mcp' ? 'mcp' : 'user',
    wizardUrl: `http://127.0.0.1:${ctx.config.port}/#/install/${draftId}`,
    plan,
    dataDir,
    fallbackIcon: icon,
    icon,
    acceptRisk: false,
    preflight: preflightSummary,
    dependencyPreview: dependencyPreviewFor(ctx, plan),
    targets: computeTargets(ctx, plan, dataDir.path),
    progress: { phase: 'idle', message: '', at },
    result: null,
    error: null,
  }
  saveDraft(ctx, draft)
  emitDraft(ctx, 'created', draft)
  audit(ctx, {
    action: 'install.draft.create',
    draftId,
    appId: plan.id,
    actor,
    summary: `创建装机草稿：${plan.name}（${plan.id}）`,
    detail: { status: 'pending', securityLevel: preflightSummary.security.level },
    startedAt,
  })
  let opened = { ok: false, message: '未请求自动打开浏览器' }
  if (payload.open !== false) {
    const browser = await openBrowser(draft.wizardUrl)
    opened = {
      ok: browser.ok === true,
      message: browser.message ?? (browser.ok ? '已在默认浏览器打开装机确认页' : '无法自动打开浏览器，请手动复制向导链接'),
    }
  }
  return { draft: decorateDraft(ctx, draft), opened }
}

function updateDraft(ctx, draftId, body, actor) {
  const startedAt = Date.now()
  if (actor === 'mcp') throw new AppError('DRAFT_EDIT_USER_ONLY', '修改装机草稿只能由你本人在界面里操作，AI 不能代改', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以修改', 409)
  const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const plan = { ...draft.plan }
  if (patch.name !== undefined) {
    if (typeof patch.name !== 'string' || patch.name.trim() === '') throw new AppError('INVALID_DRAFT_EDIT', '软件名不能为空', 400)
    if (patch.name.trim().length > 80) throw new AppError('INVALID_DRAFT_EDIT', '软件名最多 80 个字', 400)
    plan.name = patch.name.trim()
  }
  if (patch.description !== undefined) {
    if (typeof patch.description !== 'string') throw new AppError('INVALID_DRAFT_EDIT', '简介必须是文字', 400)
    if (patch.description.trim().length > 500) throw new AppError('INVALID_DRAFT_EDIT', '简介最多 500 个字', 400)
    plan.description = patch.description.trim()
  }
  if (patch.shortcut !== undefined) {
    if (typeof patch.shortcut !== 'boolean') throw new AppError('INVALID_DRAFT_EDIT', 'shortcut 只能是 true 或 false', 400)
    plan.shortcut = patch.shortcut
  }
  if (patch.paramValues !== undefined) {
    const declared = Array.isArray(plan.params) ? plan.params : []
    const currentValues = Object.fromEntries(
      declared.filter((p) => p.type !== 'secret' && p.value !== undefined).map((p) => [p.key, p.value]),
    )
    const merged = validateParamValues(declared, { ...currentValues, ...patch.paramValues })
    plan.params = declared.map((p) => (p.type === 'secret' ? p : { ...p, value: merged.get(p.key) }))
  }
  let acceptRisk = draft.acceptRisk
  if (patch.acceptRisk !== undefined) {
    if (typeof patch.acceptRisk !== 'boolean') throw new AppError('INVALID_DRAFT_EDIT', 'acceptRisk 只能是 true 或 false', 400)
    acceptRisk = patch.acceptRisk
  }
  let icon = draft.icon
  if (patch.icon !== undefined) icon = normalizeDraftIcon(patch.icon)
  let dataDir = draft.dataDir
  if (patch.dataDir !== undefined) {
    const input = patch.dataDir
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('DATA_DIR_INVALID', 'dataDir 格式不正确', 400)
    const cageData = path.join(ctx.config.appsDir, plan.id, 'data')
    if (input.mode === 'default') {
      dataDir = { ...dataDir, mode: 'default', path: cageData }
    } else if (input.mode === 'custom') {
      if (dataDir.support?.supported !== true) {
        throw new AppError('DATA_DIR_UNSUPPORTED', '这个软件没有提供可用的数据目录外迁方式，不能选择自定义数据目录', 400)
      }
      const rawPath = typeof input.path === 'string' && input.path.trim() !== '' ? input.path.trim() : dataDir.path
      dataDir = { ...dataDir, mode: 'custom', path: normalizeDataDir(rawPath, ctx.config) }
    } else {
      throw new AppError('DATA_DIR_INVALID', 'dataDir.mode 只能是 default 或 custom', 400)
    }
  }
  const updated = {
    ...draft,
    plan,
    dataDir,
    icon,
    acceptRisk,
    targets: computeTargets(ctx, plan, dataDir.path),
    updatedAt: new Date().toISOString(),
  }
  saveDraft(ctx, updated)
  emitDraft(ctx, 'updated', updated)
  audit(ctx, {
    action: 'install.draft.update',
    draftId,
    appId: plan.id,
    actor,
    summary: `修改装机草稿：${plan.name}（${plan.id}）`,
    detail: { status: updated.status },
    startedAt,
  })
  return { draft: decorateDraft(ctx, updated) }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function sendIconFile(res, abs, file) {
  const mime = iconMimeFor(file)
  if (!mime) throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  }
  if (!stat.isFile()) throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  let buffer
  try {
    buffer = fs.readFileSync(abs)
  } catch {
    throw new AppError('ICON_NOT_FOUND', '图标文件不存在', 404)
  }
  const headers = {
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  }
  if (mime === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'"
  res.writeHead(200, headers)
  res.end(buffer)
}

async function uploadDraftIcon(ctx, { req, res, params, actor }) {
  const startedAt = Date.now()
  const draftId = params.draftId
  if (actor === 'mcp') throw new AppError('ICON_UPLOAD_USER_ONLY', '上传图标只能由你本人在界面里操作，AI 不能代传', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以更换图标', 409)
  const mime = String(req.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  if (!SUPPORTED_ICON_MIMES.includes(mime)) {
    throw new AppError('ICON_FORMAT_UNSUPPORTED', '只支持 PNG、JPG、SVG、ICO 四种图标格式', 415)
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_ICON_BYTES) throw new AppError('ICON_TOO_LARGE', '图标文件不能超过 512KB', 413)
      chunks.push(chunk)
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('UPLOAD_INTERRUPTED', '图标上传中断，请重新选择图片再试', 400)
  }
  const buffer = Buffer.concat(chunks)
  if (buffer.length === 0) throw new AppError('ICON_FORMAT_UNSUPPORTED', '图标文件是空的', 415)
  const sniffed = sniffIcon(buffer, mime)
  if (sniffed.ext === 'svg') assertSafeSvg(sniffed.text)
  return withDraftLock(draftId, () => {
    const fresh = loadDraft(ctx, draftId)
    if (fresh.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
    if (fresh.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以更换图标', 409)
    const dir = stageDir(ctx, draftId)
    fs.mkdirSync(dir, { recursive: true })
    const file = `icon.${sniffed.ext}`
    for (const entry of fs.readdirSync(dir)) {
      if (ICON_FILE.test(entry) && entry !== file) fs.rmSync(path.join(dir, entry), { force: true })
    }
    fs.writeFileSync(path.join(dir, file), buffer)
    const updated = {
      ...fresh,
      icon: { kind: 'custom', file, bytes: buffer.length, mime: sniffed.mime },
      updatedAt: new Date().toISOString(),
    }
    saveDraft(ctx, updated)
    emitDraft(ctx, 'updated', updated)
    audit(ctx, {
      action: 'install.draft.icon',
      draftId,
      appId: fresh.plan.id,
      actor,
      summary: `上传自定义图标：${file}（${buffer.length} 字节）`,
      detail: { file, bytes: buffer.length },
      startedAt,
    })
    sendJson(res, 200, { ok: true, data: { draft: decorateDraft(ctx, updated) } })
  })
}

function setDraftSecret(ctx, draftId, key, body, actor) {
  const startedAt = Date.now()
  if (actor === 'mcp') throw new AppError('SECRET_USER_ONLY', '密钥只能由你本人在界面里填写，AI 不能代填', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以填写密钥', 409)
  const param = (draft.plan?.params ?? []).find((item) => item.key === key)
  if (!param) throw new AppError('PARAM_NOT_FOUND', `未找到参数：${key}`, 404)
  if (param.type !== 'secret') throw new AppError('NOT_SECRET_PARAM', `「${param.label}」不是密钥参数`, 400)
  writeEnvKey(draftEnvFile(ctx, draftId), param.envKey, body?.value)
  const updated = decorateDraft(ctx, draft)
  audit(ctx, {
    action: 'install.draft.secret.set',
    draftId,
    appId: draft.plan.id,
    actor,
    summary: `填写安装前密钥：${param.key}`,
    detail: { key: param.key, envKey: param.envKey },
    startedAt,
  })
  return { draft: updated, key: param.key, configured: true }
}

function clearDraftSecret(ctx, draftId, key, actor) {
  const startedAt = Date.now()
  if (actor === 'mcp') throw new AppError('SECRET_USER_ONLY', '密钥只能由你本人在界面里清空，AI 不能代改', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以清空密钥', 409)
  const param = (draft.plan?.params ?? []).find((item) => item.key === key)
  if (!param) throw new AppError('PARAM_NOT_FOUND', `未找到参数：${key}`, 404)
  if (param.type !== 'secret') throw new AppError('NOT_SECRET_PARAM', `「${param.label}」不是密钥参数`, 400)
  removeEnvKey(draftEnvFile(ctx, draftId), param.envKey)
  const updated = decorateDraft(ctx, draft)
  audit(ctx, {
    action: 'install.draft.secret.clear',
    draftId,
    appId: draft.plan.id,
    actor,
    summary: `清空安装前密钥：${param.key}`,
    detail: { key: param.key, envKey: param.envKey },
    startedAt,
  })
  return { draft: updated, key: param.key, configured: false }
}

function clearDraftIcon(ctx, draftId, actor) {
  const startedAt = Date.now()
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以更换图标', 409)
  removeStageDir(ctx, draftId)
  const updated = {
    ...draft,
    icon: draft.fallbackIcon ?? null,
    updatedAt: new Date().toISOString(),
  }
  saveDraft(ctx, updated)
  emitDraft(ctx, 'updated', updated)
  audit(ctx, {
    action: 'install.draft.icon',
    draftId,
    appId: draft.plan.id,
    actor,
    summary: '删除暂存自定义图标',
    detail: { cleared: true },
    startedAt,
  })
  return { draft: decorateDraft(ctx, updated) }
}

function validateCustomDataDirForConfirm(ctx, draft) {
  const dataDir = draft.dataDir ?? { mode: 'default' }
  if (dataDir.mode !== 'custom') return null
  const support = dataDir.support ?? {}
  if (support.supported !== true) {
    throw new AppError('DATA_DIR_UNSUPPORTED', '这个软件没有提供可用的数据目录外迁方式，不能选择自定义数据目录', 400)
  }
  if (draft.plan.type === 'static_web') {
    throw new AppError('DATA_DIR_NOT_WIRED', '静态网页没有启动进程，无法把数据目录接进去', 400)
  }
  const wiring = dataDir.wiring ?? {}
  const via = support.via
  if (via === 'env') {
    if (typeof wiring.envKey !== 'string' || !ENV_NAME.test(wiring.envKey)) {
      throw new AppError('DATA_DIR_NOT_WIRED', 'via=env 时必须给出合法的环境变量名 wiring.envKey', 400)
    }
    return {
      ...dataDir,
      path: normalizeDataDir(dataDir.path, ctx.config),
      wiring: { envKey: wiring.envKey, arg: null },
    }
  }
  if (via === 'arg') {
    return {
      ...dataDir,
      path: normalizeDataDir(dataDir.path, ctx.config),
      wiring: { envKey: null, arg: normalizeWiringArg(wiring.arg) },
    }
  }
  throw new AppError('DATA_DIR_NOT_WIRED', '这个软件没有说明可用的数据目录接线方式，不能选择自定义数据目录', 400)
}

function confirmDraft(ctx, draftId, body, actor) {
  const startedAt = Date.now()
  if (actor === 'mcp') throw new AppError('DRAFT_CONFIRM_USER_ONLY', '确认安装只能由你本人在界面里操作，AI 不能代你确认', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status === 'installing' || draft.status === 'installed') {
    throw new AppError('DRAFT_ALREADY_CONFIRMED', '这张装机草稿已经确认过，不能重复确认', 409)
  }
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以确认安装', 409)
  if (ctx.registry.exists(draft.plan.id) || fs.existsSync(ctx.registry.cageDir(draft.plan.id))) {
    throw new AppError('APP_EXISTS', `应用 ${draft.plan.id} 已存在或目录已被占用，不能重复安装`, 409)
  }
  if (activeInstalls.has(draft.plan.id)) {
    throw new AppError('APP_EXISTS', `应用 ${draft.plan.id} 正在安装中，不能并发安装`, 409)
  }
  let acceptRisk = draft.acceptRisk === true
  if (body && typeof body === 'object' && !Array.isArray(body) && body.acceptRisk !== undefined) acceptRisk = body.acceptRisk === true
  if (draft.preflight?.security?.level === 'red' || draft.preflight?.security?.level === 'yellow' || draft.preflight?.requiresUserConsent === true) {
    if (!acceptRisk) {
      const level = draft.preflight?.security?.level
      throw new AppError(
        'RISK_NOT_ACCEPTED',
        level === 'red'
          ? '静态安全初筛为红色，必须由你在界面里明确勾选已知风险后才能安装'
          : '静态安全初筛为黄色，需要你在界面里确认已知风险后才能安装',
        409,
      )
    }
  }
  const customDataDir = validateCustomDataDirForConfirm(ctx, draft)
  const finalDataDir = customDataDir ?? draft.dataDir
  const at = new Date().toISOString()
  const updated = {
    ...draft,
    acceptRisk,
    dataDir: finalDataDir,
    targets: computeTargets(ctx, draft.plan, finalDataDir.path),
    status: 'installing',
    progress: { phase: 'scaffold', message: '正在准备安装文件夹…', at },
    updatedAt: at,
    error: null,
    result: null,
  }
  activeInstalls.add(draft.plan.id)
  saveDraft(ctx, updated)
  audit(ctx, {
    action: 'install.draft.confirm',
    draftId,
    appId: draft.plan.id,
    actor,
    summary: `用户确认安装：${draft.plan.name}（${draft.plan.id}）`,
    detail: { status: 'installing' },
    startedAt,
  })
  emitDraft(ctx, 'updated', updated)
  emitProgress(ctx, updated, 'scaffold', updated.progress.message, at)
  setImmediate(() => {
    runPipeline(ctx, draftId).catch((error) => ctx.onError?.(error))
  })
  return { draft: decorateDraft(ctx, updated) }
}

async function runPipeline(ctx, draftId) {
  let draft
  try {
    draft = readJson(draftFile(ctx, draftId))
  } catch {
    return
  }
  if (!draft || draft.status !== 'installing') return
  const plan = draft.plan
  const id = plan.id
  const cage = path.join(ctx.config.appsDir, id)
  const setPhase = (phase, message) => {
    const at = new Date().toISOString()
    draft.progress = { phase, message, at }
    draft.updatedAt = at
    saveDraft(ctx, draft)
    emitProgress(ctx, draft, phase, message, at)
  }
  let finalized = null
  let ownedTxId = null
  try {
    const scaffolded = await scaffold(ctx, {
      id,
      type: plan.type,
      name: plan.name,
      source: plan.source,
      port: plan.port ?? undefined,
      acceptRisk: draft.acceptRisk === true,
    })
    ownedTxId = scaffolded.txId ?? null
    if (plan.type === 'web_service' && scaffolded.port) {
      plan.port = scaffolded.port
      draft.plan = plan
    }
    let finalIcon = draft.icon ?? null
    if (finalIcon?.kind === 'custom') {
      const sourceFile = iconFileFor(stageDir(ctx, draftId), finalIcon.file)
      if (!fs.existsSync(sourceFile)) {
        throw new AppError('ICON_NOT_FOUND', '暂存图标文件已丢失，请重新上传或删除图标后再确认安装', 404)
      }
      const targetFile = path.join(cage, finalIcon.file)
      try {
        fs.renameSync(sourceFile, targetFile)
      } catch {
        fs.copyFileSync(sourceFile, targetFile)
        fs.rmSync(sourceFile, { force: true })
      }
      finalIcon = { kind: 'custom', file: finalIcon.file, bytes: finalIcon.bytes ?? 0, mime: finalIcon.mime }
    }
    let finalDataDir = null
    if (draft.dataDir?.mode === 'custom') {
      finalDataDir = normalizeDataDir(draft.dataDir.path, ctx.config)
      fs.mkdirSync(finalDataDir, { recursive: true })
    }
    const stagedSecrets = readEnvFile(draftEnvFile(ctx, draftId))
    if (stagedSecrets.size > 0) {
      const targetEnv = envFileFor(cage)
      for (const param of plan.params ?? []) {
        if (param.type !== 'secret') continue
        const val = stagedSecrets.get(param.envKey)
        if (typeof val === 'string' && val !== '') {
          writeEnvKey(targetEnv, param.envKey, val)
        }
      }
    }
    setPhase('deps', '正在安装依赖…')
    await installDeps(ctx, { id, rollbackOnFailure: true })
    setPhase('finalize', '正在真机验收并写入说明书…')
    const customManifest = plan.manifest && typeof plan.manifest === 'object' ? plan.manifest : {}
    const hasCustomLaunch = Boolean(customManifest.launch?.command)
    const hasCustomStatic = Boolean(customManifest.static?.dir)
    let detected = null
    if ((plan.type === 'static_web' && hasCustomStatic) || (plan.type !== 'static_web' && hasCustomLaunch)) {
      try {
        detected = detectLaunchFor(ctx, id)
      } catch {
        detected = null
      }
    } else {
      detected = detectLaunchFor(ctx, id)
    }

    const manifestOverride = {
      description: plan.description ?? '',
      usageHint: plan.usageHint ?? '',
      icon: finalIcon,
      ...(finalDataDir ? { dataDir: finalDataDir } : {}),
    }

    if (plan.type === 'static_web') {
      if (customManifest.static) {
        manifestOverride.static = { ...(detected?.static ?? {}), ...customManifest.static }
      }
    } else {
      const mergedLaunch = {
        ...(detected?.launch ?? {}),
        ...(customManifest.launch ?? {}),
      }
      if (detected?.launch?.env || customManifest.launch?.env) {
        mergedLaunch.env = { ...(detected?.launch?.env ?? {}), ...(customManifest.launch?.env ?? {}) }
      }
      if (finalDataDir && draft.dataDir.support?.via === 'env') {
        mergedLaunch.env = { ...(mergedLaunch.env ?? {}), [draft.dataDir.wiring.envKey]: '${DATA}' }
      }
      if (finalDataDir && draft.dataDir.support?.via === 'arg') {
        const baseArgs = Array.isArray(mergedLaunch.args) ? mergedLaunch.args : []
        mergedLaunch.args = [...baseArgs, ...normalizeWiringArg(draft.dataDir.wiring.arg)]
      }
      if (plan.type === 'web_service') {
        manifestOverride.port = plan.port
        manifestOverride.openPath = customManifest.openPath ?? detected?.openPath ?? '/'
        const hasPortInArgs = Array.isArray(mergedLaunch.args) && mergedLaunch.args.some((a) => String(a).includes('${PORT}'))
        if (!hasPortInArgs && mergedLaunch.env?.PORT === undefined) {
          mergedLaunch.env = { ...(mergedLaunch.env ?? {}), PORT: '${PORT}' }
        }
      }
      if (Object.keys(mergedLaunch).length > 0 && mergedLaunch.command) {
        manifestOverride.launch = mergedLaunch
      }
    }
    finalized = await finalize(ctx, {
      id,
      shortcut: plan.shortcut === true,
      manifest: manifestOverride,
      envKeyNames: plan.envKeyNames ?? [],
      params: Array.isArray(plan.params) && plan.params.length > 0 ? plan.params : undefined,
      dataPaths: plan.dataPaths ?? [],
      outputPaths: plan.outputPaths ?? [],
      externalPaths: plan.externalPaths ?? [],
      verifyTimeoutMs: plan.verifyTimeoutMs ?? 30000,
    })
  } catch (error) {
    let rollbackInfo = error?.details?.rollback ?? null
    if (!rollbackInfo && ownedTxId && fs.existsSync(cage)) {
      try {
        rollbackInfo = await rollback(ctx, id, 'draft-confirm-error', { requireOwnership: true, txId: ownedTxId })
      } catch (rollbackError) {
        rollbackInfo = { rolledBack: false, reason: 'rollback-error', error: rollbackError.message }
      }
    }
    const details = {
      ...(error?.details && typeof error.details === 'object' ? error.details : {}),
      ...(rollbackInfo ? { rollback: rollbackInfo } : {}),
    }
    // Git 来源在草稿阶段只能给 unknown，克隆后才扫出红灯：退回到待确认，让用户在第 1 步补勾选。
    if (error?.code === 'RISK_NOT_ACCEPTED' && plan.source?.kind === 'git' && details.security) {
      const pendingAt = new Date().toISOString()
      draft.status = 'pending'
      draft.acceptRisk = false
      draft.preflight = {
        ...(draft.preflight ?? {}),
        security: details.security,
        requiresUserConsent: true,
        ok: true,
      }
      draft.error = null
      draft.progress = { phase: 'idle', message: '克隆后发现高风险代码，请在第 1 步重新核对并确认后再安装', at: pendingAt }
      draft.updatedAt = pendingAt
      draft.expiresAt = new Date(Date.now() + DRAFT_TTL_MS).toISOString()
      saveDraft(ctx, draft)
      emitDraft(ctx, 'updated', draft)
      audit(ctx, {
        action: 'install.draft.confirm',
        draftId,
        appId: id,
        actor: 'system',
        status: 'pending',
        summary: 'Git 来源克隆后扫出高风险，已退回待确认等待用户核对',
        detail: { code: 'RISK_NOT_ACCEPTED', level: details.security.level },
      })
      return
    }
    const at = new Date().toISOString()
    draft.status = 'failed'
    draft.error = { code: error?.code ?? 'INSTALL_FAILED', message: error?.message ?? '安装失败', details }
    draft.progress = { phase: 'failed', message: `安装失败：${error?.message ?? '未知错误'}`, at }
    draft.updatedAt = at
    removeStageDir(ctx, draftId)
    saveDraft(ctx, draft)
    emitProgress(ctx, draft, 'failed', draft.progress.message, at)
    emitDraft(ctx, 'failed', draft)
    audit(ctx, {
      action: 'install.draft.confirm',
      draftId,
      appId: id,
      actor: 'system',
      status: 'failed',
      summary: `装机失败：${error?.message ?? '未知错误'}`,
      detail: { code: draft.error.code, rolledBack: rollbackInfo?.rolledBack ?? null },
    })
    return
  } finally {
    activeInstalls.delete(id)
  }
  const at = new Date().toISOString()
  draft.status = 'installed'
  draft.result = {
    appId: id,
    app: finalized.app,
    verification: finalized.verification,
    shortcut: finalized.shortcut,
    handover: finalized.handover,
  }
  draft.error = null
  draft.progress = { phase: 'done', message: '安装完成，已写入台账', at }
  draft.updatedAt = at
  removeStageDir(ctx, draftId)
  saveDraft(ctx, draft)
  emitProgress(ctx, draft, 'done', draft.progress.message, at)
  emitDraft(ctx, 'installed', draft)
  ctx.events?.emit('app_state', { appId: id, action: 'installed', at })
  audit(ctx, {
    action: 'install.draft.confirm',
    draftId,
    appId: id,
    actor: 'system',
    summary: `装机完成：${plan.name}（${id}）`,
    detail: { status: 'installed' },
  })
}

function cancelDraft(ctx, draftId, actor) {
  if (actor === 'mcp') throw new AppError('DRAFT_CANCEL_USER_ONLY', '取消装机草稿只能由你本人在界面里操作，AI 不能代取消', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', '只有待确认的草稿可以取消', 409)
  const at = new Date().toISOString()
  const updated = { ...draft, status: 'cancelled', updatedAt: at, progress: { phase: 'idle', message: '用户已取消装机', at } }
  removeStageDir(ctx, draftId)
  saveDraft(ctx, updated)
  emitDraft(ctx, 'cancelled', updated)
  audit(ctx, {
    action: 'install.draft.cancel',
    draftId,
    appId: draft.plan.id,
    actor,
    summary: `取消装机草稿：${draft.plan.name}（${draft.plan.id}）`,
    detail: { status: 'cancelled' },
  })
  return { draft: decorateDraft(ctx, updated) }
}

// 失败后重试：只把失败草稿重置回待确认，重新跑一次真实预检，绝不代替用户点安装。
async function retryDraft(ctx, draftId, actor) {
  const startedAt = Date.now()
  if (actor === 'mcp') throw new AppError('DRAFT_RETRY_USER_ONLY', '重新尝试安装只能由你本人在界面里操作，AI 不能代确认', 403)
  const draft = loadDraft(ctx, draftId)
  if (draft.status === 'expired') throw new AppError('DRAFT_EXPIRED', '这张装机草稿已过期，请让 AI 重新提交', 409)
  if (draft.status !== 'failed') throw new AppError('DRAFT_NOT_FAILED', '只有安装失败的草稿可以重新尝试', 409)
  const id = draft.plan.id
  if (ctx.registry.exists(id) || fs.existsSync(ctx.registry.cageDir(id))) {
    throw new AppError('APP_EXISTS', `应用 ${id} 已存在或目录已被占用，不能重复安装`, 409)
  }
  const result = await preflight(ctx, {
    type: draft.plan.type,
    source: draft.plan.source,
    port: draft.plan.port ?? undefined,
    requirements: draft.plan.requirements,
  })
  if (result.rejected?.code === 'UNSUPPORTED_FORM') throw new AppError('UNSUPPORTED_FORM', result.rejected.message, 400)
  if (result.ok !== true) {
    throw new AppError('PREFLIGHT_BLOCKED', `环境预检未通过：${(result.blockers ?? []).join('；') || '存在阻断项'}`, 422, {
      blockers: result.blockers ?? [],
      warnings: result.warnings ?? [],
      environment: result.environment ?? {},
    })
  }
  const preflightSummary = summarizePreflight(result)
  const plan = { ...draft.plan }
  if (plan.type === 'web_service') plan.port = preflightSummary.port ?? plan.port
  const now = new Date()
  const at = now.toISOString()
  const updated = {
    ...draft,
    status: 'pending',
    plan,
    preflight: preflightSummary,
    dependencyPreview: dependencyPreviewFor(ctx, plan),
    targets: computeTargets(ctx, plan, draft.dataDir.path),
    // 重试等于重新走一遍向导，风险确认必须由用户重新勾选，不能沿用上一次的同意。
    acceptRisk: false,
    error: null,
    result: null,
    progress: { phase: 'idle', message: '已重置为待确认，请核对后重新安装', at },
    expiresAt: new Date(now.getTime() + DRAFT_TTL_MS).toISOString(),
    updatedAt: at,
  }
  saveDraft(ctx, updated)
  emitDraft(ctx, 'updated', updated)
  audit(ctx, {
    action: 'install.draft.retry',
    draftId,
    appId: id,
    actor,
    summary: `重新尝试安装：${updated.plan.name}（${id}）`,
    detail: { status: 'pending' },
    startedAt,
  })
  return { draft: decorateDraft(ctx, updated) }
}

export function reconcileInterruptedDrafts(ctx) {
  let entries = []
  try {
    entries = fs.readdirSync(draftsDir(ctx), { withFileTypes: true })
  } catch {
    return []
  }
  const reconciled = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    let draft
    try {
      draft = readJson(path.join(draftsDir(ctx), entry.name))
    } catch {
      continue
    }
    if (!draft || draft.status !== 'installing' || !DRAFT_ID.test(draft.draftId ?? '')) continue
    const appId = draft.plan?.id
    const at = new Date().toISOString()
    if (appId && ctx.registry.exists(appId)) {
      const app = ctx.registry.get(appId)
      const cage = ctx.registry.cageDir(appId)
      const fixed = {
        ...draft,
        status: 'installed',
        error: null,
        progress: { phase: 'done', message: '安装已完成（服务重启后对账恢复）', at },
        updatedAt: at,
        result: draft.result ?? {
          appId,
          app,
          verification: { ok: true, note: '服务重启后根据已落盘说明书恢复状态' },
          shortcut: null,
          handover: {
            manifest: path.join(cage, 'agenttrace.app.json'),
            logFile: path.join(cage, 'logs', 'runtime.log'),
            dataDir: app.dataDir ?? path.join(cage, 'data'),
            outputsDir: path.join(cage, 'outputs'),
            url: app.type === 'web_service' ? `http://127.0.0.1:${app.port}${app.openPath ?? '/'}` : null,
          },
        },
      }
      removeStageDir(ctx, draft.draftId)
      saveDraft(ctx, fixed)
      reconciled.push(fixed)
      audit(ctx, {
        action: 'install.draft.reconcile',
        draftId: draft.draftId,
        appId,
        actor: 'system',
        summary: `服务重启对账：草稿已恢复为完成（${appId}）`,
        detail: { status: 'installed' },
      })
      continue
    }
    const failed = {
      ...draft,
      status: 'failed',
      error: {
        code: 'INSTALL_INTERRUPTED',
        message: '安装过程中后台服务中断，未完成托管；已有目录未被自动删除，请核对后重新提交装机',
      },
      progress: { phase: 'failed', message: '安装被服务重启中断', at },
      updatedAt: at,
    }
    removeStageDir(ctx, draft.draftId)
    saveDraft(ctx, failed)
    reconciled.push(failed)
    audit(ctx, {
      action: 'install.draft.reconcile',
      draftId: draft.draftId,
      appId: appId ?? null,
      actor: 'system',
      status: 'failed',
      summary: `服务重启对账：中断草稿已标记失败（${draft.draftId}）`,
      detail: { code: 'INSTALL_INTERRUPTED' },
    })
  }
  return reconciled
}

export function registerInstallDraftRoutes(ctx, route) {
  route('POST', '/api/install/drafts', async ({ body, actor }) => createDraft(ctx, body, actor))
  route('GET', '/api/install/drafts', () => ({ drafts: listDrafts(ctx).map((item) => decorateDraft(ctx, item)) }))
  route('GET', '/api/install/drafts/:draftId', ({ params }) => ({
    draft: decorateDraft(ctx, loadDraft(ctx, params.draftId)),
  }))
  route('PUT', '/api/install/drafts/:draftId', ({ params, body, actor }) =>
    withDraftLock(params.draftId, () => updateDraft(ctx, params.draftId, body, actor)),
  )
  route(
    'PUT',
    '/api/install/drafts/:draftId/secrets/:key',
    ({ params, body, actor }) =>
      withDraftLock(params.draftId, () => setDraftSecret(ctx, params.draftId, params.key, body, actor)),
    { sensitive: true },
  )
  route(
    'DELETE',
    '/api/install/drafts/:draftId/secrets/:key',
    ({ params, actor }) =>
      withDraftLock(params.draftId, () => clearDraftSecret(ctx, params.draftId, params.key, actor)),
    { sensitive: true },
  )
  route(
    'POST',
    '/api/install/drafts/:draftId/icon',
    async (args) => {
      try {
        await uploadDraftIcon(ctx, args)
      } catch (error) {
        if (!args.res.headersSent) {
          audit(ctx, {
            action: 'install.draft.icon',
            draftId: args.params.draftId,
            actor: args.actor,
            status: 'failed',
            summary: error?.message ?? '上传图标失败',
            detail: { code: error?.code ?? null },
          })
        }
        throw error
      }
    },
    { raw: true },
  )
  route('DELETE', '/api/install/drafts/:draftId/icon', ({ params, actor }) => {
    if (actor === 'mcp') throw new AppError('ICON_UPLOAD_USER_ONLY', '更换图标只能由你本人在界面里操作，AI 不能代改', 403)
    return withDraftLock(params.draftId, () => clearDraftIcon(ctx, params.draftId, actor))
  })
  route(
    'GET',
    '/api/install/drafts/:draftId/icon',
    ({ res, params }) => {
      const draft = loadDraft(ctx, params.draftId)
      if (draft.icon?.kind !== 'custom') throw new AppError('ICON_NOT_FOUND', '这张草稿没有自定义图标', 404)
      const abs = iconFileFor(stageDir(ctx, params.draftId), draft.icon.file)
      sendIconFile(res, abs, draft.icon.file)
    },
    { raw: true },
  )
  route('POST', '/api/install/drafts/:draftId/confirm', ({ params, body, actor }) =>
    withDraftLock(params.draftId, () => confirmDraft(ctx, params.draftId, body, actor)),
  )
  route('POST', '/api/install/drafts/:draftId/cancel', ({ params, actor }) =>
    withDraftLock(params.draftId, () => cancelDraft(ctx, params.draftId, actor)),
  )
  route('POST', '/api/install/drafts/:draftId/retry', ({ params, actor }) =>
    withDraftLock(params.draftId, () => retryDraft(ctx, params.draftId, actor)),
  )
  route(
    'GET',
    '/api/apps/:id/icon',
    ({ res, params }) => {
      const app = ctx.registry.get(params.id)
      if (app.icon?.kind !== 'custom') throw new AppError('ICON_NOT_FOUND', '这个应用没有自定义图标', 404)
      const abs = iconFileFor(ctx.registry.cageDir(app.id), app.icon.file)
      sendIconFile(res, abs, app.icon.file)
    },
    { raw: true },
  )
}
