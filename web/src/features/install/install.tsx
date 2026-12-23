import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useParams } from 'react-router'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  FileCode2,
  FolderLock,
  Globe,
  HardDriveDownload,
  HelpCircle,
  KeyRound,
  Loader2,
  PackageCheck,
  PackagePlus,
  Pencil,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TerminalSquare,
  User,
  X,
  XCircle,
} from 'lucide-react'
import { Status } from '../../components/primitives/base'
import { HoverCard } from '../../components/overlays/hint'
import { Flash, Pill, PillStatus, useFlash } from '../../components/patterns/kit'
import { agentTrace, agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { useStore } from '../../app/bootstrap/scope'
import { ApiError, failureText } from '../../services/agenttrace-api'
import { copyText } from '../../lib/clipboard'
import { BUILTIN_ICON_LABELS, ICON_BASE_LABELS, TypeIcon } from '../apps/type-icon'
import { usageGuideFor } from '../apps/format'
import {
  DAEMON_CLOSED_LOOP,
  DEMO_AI_PROMPT,
  DEMO_MCP_PAYLOAD,
  DEMO_RECON_STEPS,
  MCP_FORBIDDEN_ACTIONS,
  MCP_TOOLS_GROUPS,
  parseInlineMarkdown,
  parseSkillMarkdown,
  REAL_SKILL_MD,
} from './demo-protocol'
import {
  BUILTIN_ICON_NAMES,
  ICON_BASES,
  isHexIconBase,
  type AppParam,
  type AppType,
  type BuiltinIconName,
  type IconBase,
  type InstallDraft,
  type InstallDraftPatch,
  type InstallPhase,
  type ParamValue,
} from '../../domain/agenttrace'
import './install.css'

const plainText = (text: string | null | undefined) => text ?? ''

function buildInstallFailurePrompt(draft: InstallDraft, logLines: string[]): string {
  const src = draft.plan.source
  const sourceText =
    src.kind === 'git'
      ? `Git(${src.url ?? ''})`
      : src.kind === 'zip'
        ? `Zip(${src.path ?? ''})`
        : `Local(${src.path ?? ''})`
  const lines = [
    `我在 AgentTrace 安装「${draft.plan.name || draft.plan.id}」（形态：${draft.plan.type}，来源：${sourceText}）时失败了，请帮我分析原因并给出修复方案（如需修改参数或补充兼容适配，请重新生成装机草稿）：`,
    `- 草稿 ID：${draft.draftId}`,
    `- 错误码：${draft.error?.code ?? 'UNKNOWN'}`,
    `- 错误信息：${draft.error?.message ?? '安装中途出错了'}`,
  ]
  const tail = logLines.slice(-25)
  if (tail.length > 0) {
    lines.push('- 安装日志尾部：', '```', ...tail, '```')
  }
  return lines.join('\n')
}

const NAME_MAX = 40
const DESC_MAX = 200

function paramPreviewMeta(param: AppParam) {
  if (param.type === 'secret') {
    return '安全存储：装好后由本机守护进程写入软件自己的 .env，不进说明书也不回显'
  }
  if (param.type === 'number') {
    const def = param.value ?? param.min ?? 0
    return `默认：${def}${param.unit ?? ''}（范围 ${param.min ?? 0}～${param.max ?? ''}）`
  }
  if (param.type === 'switch') {
    return `默认：${param.value === true ? '开启' : '关闭'}`
  }
  if (param.value !== undefined && param.value !== '') {
    return `默认：${String(param.value)}`
  }
  return '装好后可在软件详情里按需填写'
}
const ICON_MAX_BYTES = 512 * 1024
const ICON_MIMES = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']
const ICON_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}
// 72 个内置图标按 4×6 分页：每页 24 个，共 3 页。
const ICONS_PER_PAGE = 24
const ICON_PAGES = Array.from({ length: Math.ceil(BUILTIN_ICON_NAMES.length / ICONS_PER_PAGE) }, (_, index) => index)
function iconPageOf(name: BuiltinIconName) {
  const index = BUILTIN_ICON_NAMES.indexOf(name)
  return index < 0 ? 0 : Math.floor(index / ICONS_PER_PAGE)
}
const TYPE_TITLES: Record<AppType, string> = {
  web_service: '网页工具',
  static_web: '静态网页',
  script: '小脚本',
  portable_exe: '便携软件',
}
const POLL_MS = 1500
const PHASES: { phase: InstallPhase; title: string }[] = [
  { phase: 'scaffold', title: '准备文件夹' },
  { phase: 'deps', title: '安装依赖' },
  { phase: 'finalize', title: '真机验收' },
  { phase: 'done', title: '完成' },
]
const WIZARD_STEP_DEFS: { key: 'security' | 'identity' | 'params' | 'confirm'; label: string }[] = [
  { key: 'security', label: '安全体检' },
  { key: 'identity', label: '外观与位置' },
  { key: 'params', label: '常用设置' },
  { key: 'confirm', label: '确认并安装' },
]

type WizardStepKey = (typeof WIZARD_STEP_DEFS)[number]['key']

function extractParamValues(list: AppParam[]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const param of list) {
    if (param.type === 'secret') continue
    if (param.value !== undefined) {
      out[param.key] = param.value
    } else if (param.type === 'number') {
      out[param.key] = param.min ?? 0
    } else if (param.type === 'switch') {
      out[param.key] = false
    } else if (param.type === 'select') {
      out[param.key] = param.options?.[0]?.[0] ?? ''
    } else {
      out[param.key] = ''
    }
  }
  return out
}

function validateSingleParam(param: AppParam, value: ParamValue): string {
  if (param.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `请输入 ${param.min ?? 0}～${param.max ?? ''} 之间的数字`
    }
    if ((param.min !== undefined && value < param.min) || (param.max !== undefined && value > param.max)) {
      return `请输入 ${param.min ?? 0}～${param.max ?? ''} 之间的数字`
    }
  }
  return ''
}

type SecurityFinding = {
  severity: 'red' | 'yellow' | 'unknown'
  rule: string
  title: string
  detail: string
  location: string
  riskTier: 'high' | 'medium' | 'low'
  riskLabel: string
  plainReason: string
}

type SecurityBucket = {
  key: string
  title: string
  explain: string
  icon: typeof ShieldCheck
  items: SecurityFinding[]
  note?: string
}

const BUCKET_DEFS: { key: string; title: string; explain: string; icon: typeof ShieldCheck; rules: string[] }[] = [
  {
    key: 'system',
    title: '删除系统重要文件',
    explain: '检查软件里有没有批量删除电脑系统目录、桌面文件或关闭系统防护的危险指令。',
    icon: ShieldAlert,
    rules: ['system-delete', 'security-tamper'],
  },
  {
    key: 'privilege',
    title: '改动系统设置或索要管理员',
    explain: '检查是否会修改 Windows 注册表、提升为管理员权限，或新建系统账户。',
    icon: KeyRound,
    rules: ['registry-write', 'privilege-escalation'],
  },
  {
    key: 'payload',
    title: '悄悄下载运行或传走密码',
    explain: '检查是否会从网上下载程序后直接运行，或同时读取本机密码/密钥并发往网络。',
    icon: HardDriveDownload,
    rules: ['download-execute', 'credential-exfil'],
  },
  {
    key: 'network',
    title: '联网或访问软件外的文件夹',
    explain: '有些工具需要联网下载词库、调用接口，或读写你指定的论文文件夹；这里帮你提前看清它连了哪、动了哪。',
    icon: Globe,
    rules: ['network-call', 'outside-write', 'api-key-network'],
  },
  {
    key: 'process',
    title: '自动启动其他程序或脚本',
    explain: '检查软件是否会在安装或运行时自动拉起终端命令、子程序，或附带 .env 配置文件。',
    icon: Cpu,
    rules: ['child-process', 'lifecycle-script', 'env-file'],
  },
]

const SECURITY_HERO: Record<
  InstallDraft['preflight']['security']['level'],
  { tone: 'success' | 'warning' | 'error' | 'neutral'; title: string }
> = {
  green: { tone: 'success', title: '静态体检通过 · 未发现常见风险项' },
  yellow: { tone: 'warning', title: '发现需要留意的常规特征，可点击卡片查看详情' },
  red: { tone: 'error', title: '发现高危特征，请务必点击查看详情后再决定是否安装' },
  unknown: { tone: 'neutral', title: '来源需解包/克隆后才能扫描，安装时会自动补扫' },
}

function iconMime(file: File) {
  if (file.type) return file.type
  return ICON_EXTENSIONS[file.name.slice(file.name.lastIndexOf('.')).toLowerCase()] ?? ''
}

function parseFinding(raw: unknown): SecurityFinding {
  if (typeof raw === 'string') {
    return {
      severity: 'yellow',
      rule: 'other',
      title: '安全提醒',
      detail: plainText(raw),
      location: '',
      riskTier: 'medium',
      riskLabel: '需留意 · 无法判断意图',
      plainReason: '静态扫描无法完全确认具体意图，请确认软件来源可信。',
    }
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const severity = record.severity === 'red' ? 'red' : record.severity === 'yellow' ? 'yellow' : 'unknown'
    const rule = typeof record.rule === 'string' && record.rule.trim() ? record.rule.trim() : 'other'
    const title =
      ['title', 'message', 'detail', 'text']
        .map((key) => record[key])
        .find((v) => typeof v === 'string' && v.trim() !== '') ?? '安全提醒'
    const detail =
      ['message', 'snippet', 'detail', 'text']
        .map((key) => record[key])
        .find((v) => typeof v === 'string' && v.trim() !== '' && v !== title) ?? ''
    const file = typeof record.file === 'string' ? record.file.trim() : ''
    const line = typeof record.line === 'number' && record.line > 0 ? `第 ${record.line} 行` : ''
    const location = [file, line].filter(Boolean).join(' · ')
    const riskTier =
      record.riskTier === 'high' || record.riskTier === 'medium' || record.riskTier === 'low'
        ? record.riskTier
        : severity === 'red'
          ? 'high'
          : 'medium'
    const riskLabel =
      typeof record.riskLabel === 'string' && record.riskLabel.trim()
        ? record.riskLabel.trim()
        : riskTier === 'high'
          ? '高风险 · 危险操作'
          : riskTier === 'low'
            ? '低风险 · 常见正常行为'
            : '需留意 · 无法判断意图'
    const plainReason =
      typeof record.plainReason === 'string' && record.plainReason.trim()
        ? record.plainReason.trim()
        : riskTier === 'high'
          ? '命中明确的高危操作规则，请谨慎核对来源。'
          : '静态扫描无法完全确认具体意图，请确认软件来源可信。'
    return { severity, rule, title: String(title), detail: String(detail), location, riskTier, riskLabel, plainReason }
  }
  return {
    severity: 'yellow',
    rule: 'other',
    title: String(raw),
    detail: '',
    location: '',
    riskTier: 'medium',
    riskLabel: '需留意 · 无法判断意图',
    plainReason: '静态扫描无法完全确认具体意图，请确认软件来源可信。',
  }
}

function renderFindingItem(item: SecurityFinding, key: number) {
  return (
    <li key={key} className="installFindingItem" data-tier={item.riskTier}>
      <div className="installFindingHead">
        <span className="installRiskTag" data-tier={item.riskTier}>
          {item.riskLabel}
        </span>
        <strong>{item.title}</strong>
      </div>
      <p className="installFindingReason">{item.plainReason}</p>
      {(item.detail || item.location) && (
        <div className="installFindingCode">
          {item.detail && <span className="installMono">{item.detail}</span>}
          {item.location && <span className="installNote">{item.location}</span>}
        </div>
      )}
    </li>
  )
}

function buildSecurityBuckets(security: InstallDraft['preflight']['security']): SecurityBucket[] {
  const parsed = security.findings.map(parseFinding)
  const knownRules = new Set(BUCKET_DEFS.flatMap((def) => def.rules))
  const buckets: SecurityBucket[] = BUCKET_DEFS.map((def) => ({
    key: def.key,
    title: def.title,
    explain: def.explain,
    icon: def.icon,
    items: parsed.filter((item) => def.rules.includes(item.rule)),
  }))
  const otherItems = parsed.filter((item) => !knownRules.has(item.rule))
  const notes: string[] = []
  if (security.level === 'unknown') notes.push('当前为未解包来源，安装时会自动补扫并在标红时拦截')
  if (security.truncated) notes.push('部分大文件或深层目录超出扫描上限，未全量覆盖')
  if (security.reason) notes.push(plainText(security.reason))
  if (security.coverage) notes.push(plainText(security.coverage))
  buckets.push({
    key: 'other',
    title: '其他提醒与未扫描范围',
    explain: '未归入前 5 类的特殊规则提示，以及因体积上限或未解包暂未扫描到的范围。',
    icon: HelpCircle,
    items: otherItems,
    note: notes.join('；') || undefined,
  })
  return buckets
}

function stepIndex(phase: InstallPhase) {
  const index = PHASES.findIndex((item) => item.phase === phase)
  return index < 0 ? 0 : index
}

function renderInlineMd(text: string) {
  return parseInlineMarkdown(text).map((part, idx) => {
    if (part.kind === 'bold') return <strong key={idx}>{part.text}</strong>
    if (part.kind === 'code') {
      return (
        <code key={idx} className="installMdCode">
          {part.text}
        </code>
      )
    }
    if (part.kind === 'link') {
      return (
        <span key={idx} className="installMdRef" title={part.href}>
          {part.label}
        </span>
      )
    }
    return <span key={idx}>{part.text}</span>
  })
}

export function InstallPage() {
  const { draftId = '' } = useParams()
  const { store } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const navigate = useNavigate()
  const demo = trace.mode !== 'local'

  const [draft, setDraft] = useState<InstallDraft | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [wizardStep, setWizardStep] = useState<WizardStepKey>('security')
  const [theaterStage, setTheaterStage] = useState<'prompt' | 'recon' | 'done'>('done')
  const [protocolOpen, setProtocolOpen] = useState(false)
  const [protocolTab, setProtocolTab] = useState<'skill' | 'mcp' | 'pipeline'>('skill')
  const [modalBucketKey, setModalBucketKey] = useState<string | null>(null)
  const [iconPopoverOpen, setIconPopoverOpen] = useState(false)
  const [iconTab, setIconTab] = useState<'builtin' | 'upload'>('builtin')
  const [iconPage, setIconPage] = useState(0)
  // 取色器拖动期间的即时底色：先本地预览，停手后再落盘。
  const [pickerHex, setPickerHex] = useState('')

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [dataPath, setDataPath] = useState('')
  const [riskAccepted, setRiskAccepted] = useState(false)
  const [paramDraft, setParamDraft] = useState<Record<string, ParamValue>>({})
  const [paramErrors, setParamErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [askCancel, setAskCancel] = useState(false)
  const [askMissingSecrets, setAskMissingSecrets] = useState(false)
  const [saved, bumpSaved] = useFlash()
  const [copiedPrompt, bumpCopiedPrompt] = useFlash()
  const [elapsedSec, setElapsedSec] = useState(0)
  const [iconUploading, setIconUploading] = useState(false)
  const [secretEditor, setSecretEditor] = useState<Record<string, boolean>>({})
  const [secretValue, setSecretValue] = useState<Record<string, string>>({})
  const [secretErrors, setSecretErrors] = useState<Record<string, string>>({})
  const [secretBusy, setSecretBusy] = useState('')

  const fileInput = useRef<HTMLInputElement>(null)
  const iconAnchorRef = useRef<HTMLDivElement>(null)
  const iconPopoverRef = useRef<HTMLDivElement>(null)
  const defaultParamsRef = useRef<{ draftId: string; values: Record<string, ParamValue> } | null>(null)
  const saveSeqRef = useRef(0)
  const colorTimerRef = useRef<number | null>(null)

  const parsedSkill = useMemo(() => parseSkillMarkdown(REAL_SKILL_MD), [])

  const applyDraft = useCallback((next: InstallDraft) => {
    setDraft(next)
    setName(next.plan.name)
    setDescription(next.plan.description)
    setDataPath(next.dataDir.path)
    setRiskAccepted(next.acceptRisk)
    const values = extractParamValues(next.plan.params)
    setParamDraft(values)
    setParamErrors({})
    if (!defaultParamsRef.current || defaultParamsRef.current.draftId !== next.draftId) {
      defaultParamsRef.current = { draftId: next.draftId, values }
    }
  }, [])

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository || !draftId) return
      try {
        const next = await repository.installDraft(draftId, signal)
        if (signal?.aborted) return
        applyDraft(next)
        setPhase('ready')
        setMessage('')
      } catch (failure) {
        if (signal?.aborted) return
        if (failure instanceof ApiError && failure.code === 'DRAFT_NOT_FOUND') {
          setPhase('missing')
          return
        }
        setPhase('failed')
        setMessage(failureText(failure, '读取装机方案失败'))
      }
    },
    [repository, draftId, applyDraft],
  )

  useEffect(() => {
    setWizardStep('security')
    defaultParamsRef.current = null
    setTheaterStage(demo && draftId === 'demo-sample' ? 'prompt' : 'done')
    setProtocolOpen(false)
    setModalBucketKey(null)
    setIconPopoverOpen(false)
    setIconPage(0)
    setPickerHex('')
    setIconUploading(false)
    setSecretEditor({})
    setSecretValue({})
    setSecretErrors({})
    setSecretBusy('')
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load, demo, draftId])

  useEffect(() => {
    agentTrace.dismissDraftNotice()
  }, [draftId])

  useEffect(() => {
    if (!modalBucketKey && !protocolOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModalBucketKey(null)
        setProtocolOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [modalBucketKey, protocolOpen])

  useEffect(() => {
    if (!iconPopoverOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIconPopoverOpen(false)
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (iconAnchorRef.current?.contains(target) || iconPopoverRef.current?.contains(target)) return
      setIconPopoverOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [iconPopoverOpen])

  useEffect(() => {
    if (!repository) return
    return repository.subscribe((event) => {
      if (event.type !== 'install_progress') return
      const payload = event.payload as { draftId?: string; phase?: InstallPhase; message?: string; at?: string }
      if (payload.draftId !== draftId) return
      setDraft((current) =>
        current
          ? {
              ...current,
              progress: {
                phase: payload.phase ?? current.progress.phase,
                message: payload.message ?? current.progress.message,
                at: payload.at ?? current.progress.at,
              },
            }
          : current,
      )
      if (payload.phase === 'done' || payload.phase === 'failed') {
        void load()
      }
    })
  }, [repository, draftId, load])

  useEffect(() => {
    if (!repository || draft?.status !== 'installing') return
    const timer = window.setInterval(() => {
      void repository.installDraft(draftId).then(applyDraft, () => {})
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [repository, draftId, draft?.status, applyDraft])

  useEffect(() => {
    if (draft?.status !== 'installing') {
      setElapsedSec(0)
      return
    }
    const anchor = Date.parse(draft.updatedAt || draft.progress?.at || '') || Date.now()
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - anchor) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [draft?.status, draft?.updatedAt, draft?.progress?.at])

  const buckets = useMemo(() => (draft ? buildSecurityBuckets(draft.preflight.security) : []), [draft])
  const activeBucket = useMemo(
    () => buckets.find((item) => item.key === modalBucketKey) ?? null,
    [buckets, modalBucketKey],
  )

  const inFlightSavesRef = useRef(0)
  const saveWaitersRef = useRef<Array<() => void>>([])

  async function save(patch: InstallDraftPatch, done?: string) {
    if (!repository) return false
    const seq = ++saveSeqRef.current
    inFlightSavesRef.current += 1
    setBusy('save')
    setError('')
    try {
      const updated = await repository.updateInstallDraft(draftId, patch)
      if (seq === saveSeqRef.current) applyDraft(updated)
      if (done) bumpSaved()
      return true
    } catch (failure) {
      setError(failureText(failure, '没有保存成功'))
      return false
    } finally {
      setBusy('')
      inFlightSavesRef.current -= 1
      if (inFlightSavesRef.current === 0) {
        const waiters = saveWaitersRef.current.splice(0)
        waiters.forEach((resolve) => resolve())
      }
    }
  }

  // 点「下一步」时先等失焦触发的自动保存落盘：否则保存中的 busy 会把第一次点击吞掉。
  function waitForSaves() {
    if (inFlightSavesRef.current === 0) return Promise.resolve()
    return new Promise<void>((resolve) => {
      saveWaitersRef.current.push(resolve)
    })
  }

  async function goStep(next: typeof wizardStep) {
    await waitForSaves()
    setWizardStep(next)
  }

  async function commitName() {
    if (!draft) return
    const next = name.trim().slice(0, NAME_MAX)
    if (next === '') {
      setName(draft.plan.name)
      return
    }
    if (next !== draft.plan.name) await save({ name: next })
  }

  async function commitDescription() {
    if (!draft) return
    const next = description.slice(0, DESC_MAX)
    if (next !== draft.plan.description) await save({ description: next })
  }

  async function commitDataPath() {
    if (!draft || !draft.dataDir.support.supported) return
    const next = dataPath.trim()
    if (next === '' || next === draft.dataDir.path) {
      setDataPath(draft.dataDir.path)
      return
    }
    await save({ dataDir: { mode: 'custom', path: next } }, 'saved')
  }

  async function pickDataDir() {
    if (!repository?.pickDirectory) return
    setBusy('pick')
    setError('')
    let picked = ''
    try {
      const result = await repository.pickDirectory('draftDataDir', { draftId })
      if (!result.ok) return
      picked = result.path
    } catch (failure) {
      setError(failureText(failure, '没有打开文件夹选择框'))
      return
    } finally {
      setBusy('')
    }
    await save({ dataDir: { mode: 'custom', path: picked } }, 'saved')
  }

  async function chooseIcon(iconName: BuiltinIconName, base: IconBase) {
    // 手动选图标或底色时取消排队中的取色保存，避免旧颜色回写盖掉新选择。
    if (colorTimerRef.current !== null) {
      window.clearTimeout(colorTimerRef.current)
      colorTimerRef.current = null
    }
    await save({ icon: { kind: 'builtin', name: iconName, base } }, 'saved')
  }

  // 颜料盘拖动时每个像素都会触发事件：先本地预览，停顿后再写草稿。
  function previewCustomBase(hex: string) {
    if (!isHexIconBase(hex)) return
    setPickerHex(hex)
    if (colorTimerRef.current !== null) window.clearTimeout(colorTimerRef.current)
    colorTimerRef.current = window.setTimeout(() => {
      colorTimerRef.current = null
      void chooseIcon(currentName, hex)
    }, 220)
  }

  // 打开选图框前先等在途保存落盘：名称/简介的失焦保存还在途时，图标上传会和它抢同一个草稿。
  async function pickIconFile() {
    await waitForSaves()
    fileInput.current?.click()
  }

  async function uploadIcon(file: File) {
    setError('')
    if (!ICON_MIMES.includes(iconMime(file))) {
      setError('只支持 PNG、JPG、SVG 或 ICO 格式的图标')
      return
    }
    if (file.size > ICON_MAX_BYTES) {
      setError('图标不能超过 512 KB，请换一张小一点的图片')
      return
    }
    if (!repository) return
    // 选图期间窗口失焦会触发名称/简介的 onBlur 保存，这里再等一次，避免上传结果被旧草稿覆盖。
    await waitForSaves()
    setBusy('icon')
    setIconUploading(true)
    try {
      applyDraft(await repository.uploadDraftIcon(draftId, file))
      bumpSaved()
      setIconPopoverOpen(false)
    } catch (failure) {
      setError(failureText(failure, '图标没有上传成功'))
    } finally {
      setBusy('')
      setIconUploading(false)
    }
  }

  async function clearIcon() {
    if (!repository) return
    setBusy('icon')
    setError('')
    try {
      applyDraft(await repository.clearDraftIcon(draftId))
      bumpSaved()
    } catch (failure) {
      setError(failureText(failure, '没有恢复成内置图标'))
    } finally {
      setBusy('')
    }
  }

  async function confirm() {
    if (!repository || !draft) return
    setBusy('confirm')
    setError('')
    try {
      const patch: InstallDraftPatch = {}
      const nextName = name.trim().slice(0, NAME_MAX)
      if (nextName !== '' && nextName !== draft.plan.name) patch.name = nextName
      const nextDesc = description.slice(0, DESC_MAX)
      if (nextDesc !== draft.plan.description) patch.description = nextDesc
      const nextData = dataPath.trim()
      if (draft.dataDir.support.supported && nextData !== '' && nextData !== draft.dataDir.path) {
        patch.dataDir = { mode: 'custom', path: nextData }
      }
      const pendingParamValues: Record<string, ParamValue> = {}
      const nextParamErrors: Record<string, string> = {}
      for (const param of draft.plan.params) {
        if (param.type === 'secret') continue
        const val = paramDraft[param.key]
        if (val === undefined) continue
        const err = validateSingleParam(param, val)
        if (err) nextParamErrors[param.key] = err
        else if (val !== param.value) pendingParamValues[param.key] = val
      }
      if (Object.keys(nextParamErrors).length > 0) {
        setParamErrors(nextParamErrors)
        setWizardStep('params')
        setError('请先修正常用设置里的错误')
        return
      }
      if (Object.keys(pendingParamValues).length > 0) patch.paramValues = pendingParamValues
      if (Object.keys(patch).length > 0) {
        const updated = await repository.updateInstallDraft(draftId, patch)
        applyDraft(updated)
      }
      applyDraft(await repository.confirmInstallDraft(draftId, { acceptRisk: riskAccepted }))
      agentTrace.dismissDraftNotice()
    } catch (failure) {
      setError(failureText(failure, '没有开始安装'))
    } finally {
      setBusy('')
    }
  }

  async function cancel() {
    if (!repository) return
    setBusy('cancel')
    setError('')
    try {
      await repository.cancelInstallDraft(draftId)
      setAskCancel(false)
      agentTrace.dismissDraftNotice()
      void navigate('/apps')
    } catch (failure) {
      setAskCancel(false)
      setError(failureText(failure, '没有取消成功'))
    } finally {
      setBusy('')
    }
  }

  // 安装失败后：把草稿重置回待确认并重跑真实预检，用户核对后再自己点确认安装。
  async function retryInstall() {
    if (!repository) return
    setBusy('retry')
    setError('')
    try {
      applyDraft(await repository.retryInstallDraft(draftId))
      setWizardStep('security')
    } catch (failure) {
      setError(failureText(failure, '没能重新开始安装'))
    } finally {
      setBusy('')
    }
  }

  if (!repository || (phase === 'loading' && !draft)) {
    return (
      <div className="installShell">
        <div className="installWizard">
          <p className="installNote" role="status">
            正在读取装机方案…
          </p>
        </div>
      </div>
    )
  }
  if (phase === 'failed') {
    return (
      <div className="installShell">
        <div className="installWizard">
          <p className="installError" role="alert">
            {plainText(message)}
          </p>
          <div className="installActions">
            <Pill kind="outline" onClick={() => void load()}>
              重试
            </Pill>
            <Pill kind="ghost" onClick={() => void navigate('/apps')}>
              返回我的软件
            </Pill>
          </div>
        </div>
      </div>
    )
  }
  if (phase === 'missing' || !draft) {
    return (
      <div className="installShell">
        <div className="installWizard">
          <div className="installEmpty" role="status">
            <strong>没有找到这个装机方案</strong>
            <p>它可能已经过期或被取消，让 AI 重新提交一次就好。</p>
            <Pill kind="outline" onClick={() => void navigate('/apps')}>
              返回我的软件
            </Pill>
          </div>
        </div>
      </div>
    )
  }

  const editable = draft.status === 'pending'
  const showTheater = demo && draft.draftId === 'demo-sample' && editable && theaterStage !== 'done'
  const hasParams = draft.plan.params.length > 0
  const wizardSteps = hasParams ? WIZARD_STEP_DEFS : WIZARD_STEP_DEFS.filter((item) => item.key !== 'params')
  const activeStepIdx = Math.max(
    0,
    wizardSteps.findIndex((item) => item.key === wizardStep),
  )
  const defaultParamValues = defaultParamsRef.current?.values ?? {}
  const modifiedParamCount = draft.plan.params.filter(
    (item) => item.type !== 'secret' && paramDraft[item.key] !== defaultParamValues[item.key],
  ).length
  const secretWritable = Boolean(repository.setDraftSecret && repository.clearDraftSecret)
  const missingRequiredSecrets = draft.plan.params.filter(
    (param) => param.type === 'secret' && param.required === true && !draft.configuredSecrets?.[param.key],
  )

  async function commitParamValue(param: AppParam, nextValue: ParamValue) {
    const err = validateSingleParam(param, nextValue)
    setParamErrors((prev) => ({ ...prev, [param.key]: err }))
    if (err) return false
    if (nextValue === param.value) return true
    await save({ paramValues: { [param.key]: nextValue } }, 'saved')
    return true
  }

  // 密钥就地填写：只落本机独立暂存/笼内 .env，接口不回显明文，草稿里只记是否已配置。
  async function saveSecret(param: AppParam) {
    if (!repository || !repository.setDraftSecret) return
    const value = (secretValue[param.key] ?? '').trim()
    if (value === '') {
      setSecretErrors((prev) => ({ ...prev, [param.key]: '密钥不能为空' }))
      return
    }
    setSecretBusy(param.key)
    setSecretErrors((prev) => ({ ...prev, [param.key]: '' }))
    setError('')
    try {
      const result = await repository.setDraftSecret(draftId, param.key, value)
      applyDraft(result.draft)
      setSecretValue((prev) => ({ ...prev, [param.key]: '' }))
      setSecretEditor((prev) => ({ ...prev, [param.key]: false }))
      bumpSaved()
    } catch (failure) {
      setSecretErrors((prev) => ({ ...prev, [param.key]: failureText(failure, '密钥没有保存成功') }))
    } finally {
      setSecretBusy('')
    }
  }

  async function clearSecret(param: AppParam) {
    if (!repository || !repository.clearDraftSecret) return
    setSecretBusy(param.key)
    setSecretErrors((prev) => ({ ...prev, [param.key]: '' }))
    setError('')
    try {
      const result = await repository.clearDraftSecret(draftId, param.key)
      applyDraft(result.draft)
      setSecretValue((prev) => ({ ...prev, [param.key]: '' }))
      setSecretEditor((prev) => ({ ...prev, [param.key]: false }))
      bumpSaved()
    } catch (failure) {
      setSecretErrors((prev) => ({ ...prev, [param.key]: failureText(failure, '密钥没有清空成功') }))
    } finally {
      setSecretBusy('')
    }
  }

  async function resetParamsToDefault() {
    const defaults = defaultParamsRef.current?.values
    if (!defaults || Object.keys(defaults).length === 0) return
    setParamDraft(defaults)
    setParamErrors({})
    await save({ paramValues: defaults }, 'saved')
  }

  async function nextFromParams() {
    await waitForSaves()
    const pendingPatch: Record<string, ParamValue> = {}
    const nextErrors: Record<string, string> = {}
    for (const param of draft?.plan.params ?? []) {
      if (param.type === 'secret') continue
      const val = paramDraft[param.key]
      const err = validateSingleParam(param, val)
      if (err) nextErrors[param.key] = err
      else if (val !== param.value) pendingPatch[param.key] = val
    }
    setParamErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    if (Object.keys(pendingPatch).length > 0) {
      const ok = await save({ paramValues: pendingPatch }, 'saved')
      if (!ok) return
    }
    setWizardStep('confirm')
  }
  const security = draft.preflight.security
  const hero = SECURITY_HERO[security.level]
  const needsConsent =
    security.level === 'red' || (draft.preflight.requiresUserConsent && security.requiresConsent === true)
  const canPassStep1 = draft.preflight.ok && !security.blocked && (!needsConsent || riskAccepted)
  const iconUrl = repository.iconUrl({ kind: 'draft', id: draft.draftId })
  const currentIcon: InstallDraft['icon'] = draft.icon
  const currentBase: IconBase = currentIcon?.kind === 'builtin' ? currentIcon.base : 'blue'
  const currentName: BuiltinIconName = currentIcon?.kind === 'builtin' ? currentIcon.name : 'notebook'
  const previewBase: IconBase = isHexIconBase(pickerHex) ? pickerHex : currentBase
  const pickerValue = isHexIconBase(pickerHex) ? pickerHex : isHexIconBase(currentBase) ? currentBase : ''
  const pageIcons = BUILTIN_ICON_NAMES.slice(iconPage * ICONS_PER_PAGE, (iconPage + 1) * ICONS_PER_PAGE)
  const failureDetails = (draft.error?.details ?? null) as {
    rollback?: { rolledBack?: boolean; recycleError?: { message?: string } } | null
    logTail?: { runtime?: string[]; install?: string[] } | null
    verification?: { reason?: string | null } | null
  } | null
  const rollback = failureDetails?.rollback ?? null
  const rollbackFailed = rollback?.rolledBack === false
  const failureLogLines = [
    ...(failureDetails?.logTail?.install ?? []).map((line) => `[install] ${line}`),
    ...(failureDetails?.logTail?.runtime ?? []).map((line) => `[runtime] ${line}`),
  ]
  const confirmDisabled = !editable || busy !== '' || !canPassStep1
  const step = stepIndex(draft.progress.phase)

  return (
    <div className="installShell">
      <section className="installWizard" aria-label="装机确认向导">
        <header className="installHeader">
          <div className="installHeaderMeta">
            <span className="installTag">{draft.createdBy === 'mcp' ? 'AI 预填装机方案' : '装机确认向导'}</span>
            <span className="installNote">有效期至 {new Date(draft.expiresAt).toLocaleTimeString()}</span>
            {demo && <Status tone="warning">演示模式 · 虚拟沙盒</Status>}
            {demo && draft.draftId === 'demo-sample' && (
              <div className="installHeaderTools">
                <Pill kind="soft" icon={<FileCode2 size={13} />} onClick={() => setProtocolOpen(true)}>
                  三层协作架构与协议演示
                </Pill>
                {editable && theaterStage === 'done' && (
                  <Pill kind="ghost" icon={<Sparkles size={13} />} onClick={() => setTheaterStage('prompt')}>
                    重播 AI 侦察剧场
                  </Pill>
                )}
              </div>
            )}
          </div>

          {editable && !showTheater && (
            <nav className="installStepper" aria-label="装机步骤">
              {wizardSteps.map((item, idx) => {
                const state = activeStepIdx > idx ? 'done' : activeStepIdx === idx ? 'active' : 'todo'
                const locked = item.key !== 'security' && !canPassStep1
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="installStepBtn"
                    data-state={state}
                    disabled={locked}
                    aria-current={wizardStep === item.key ? 'step' : undefined}
                    onClick={() => {
                      if (locked) return
                      if (wizardStep === 'params' && item.key === 'confirm') void nextFromParams()
                      else void goStep(item.key)
                    }}
                  >
                    <span className="installStepIdx" aria-hidden="true">
                      {state === 'done' ? <CheckCircle2 size={14} /> : idx + 1}
                    </span>
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </nav>
          )}
        </header>

        {/* 选图用的 input 常驻挂载：气泡在选图期间关闭也不会卸载它，onChange 不会丢。 */}
        <input
          ref={fileInput}
          className="installFile"
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,.png,.jpg,.jpeg,.svg,.ico"
          aria-label="上传自定义图标"
          disabled={demo}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void uploadIcon(file)
          }}
        />

        {error && (
          <p className="installError" role="alert">
            {plainText(error)}
          </p>
        )}

        {showTheater && (
          <div className="installBody">
            <div className="installSecurityHero" data-tone="info">
              <div className="installHeroIcon" aria-hidden="true">
                <Sparkles size={20} />
              </div>
              <div className="installHeroText">
                <strong>
                  {theaterStage === 'prompt'
                    ? '第 1 幕 · 一句话告诉 AI 要装什么'
                    : '第 2 幕 · AI 按装机技能侦察并提交草稿'}
                </strong>
                <span className="installNote">
                  演示剧本 · 对应本机真实 MCP 协议与 SKILL.md（不可自由输入，点按钮逐步观看）
                </span>
              </div>
            </div>

            {theaterStage === 'prompt' ? (
              <div className="installTheaterChat">
                <div className="installBubble" data-role="user">
                  <span className="installBubbleAvatar" aria-hidden="true">
                    <User size={15} />
                  </span>
                  <div className="installBubbleBody">
                    <strong>我（在 TRAE 对话框发送需求）</strong>
                    <p>{DEMO_AI_PROMPT}</p>
                  </div>
                </div>
                <div className="installBubble" data-role="ai">
                  <span className="installBubbleAvatar" aria-hidden="true">
                    <Bot size={15} />
                  </span>
                  <div className="installBubbleBody">
                    <strong>TRAE 助手（已加载装机技能 SKILL.md）</strong>
                    <p>
                      收到，我将先只读侦察来源目录、探测数据外迁能力并做静态安全初筛，随后通过 MCP
                      提交装机草稿交由你确认，不会擅自落盘。
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <ol className="installReconList">
                {DEMO_RECON_STEPS.map((item, idx) => (
                  <li key={item.key}>
                    <span className="installReconIdx" aria-hidden="true">
                      <CheckCircle2 size={15} />
                    </span>
                    <div className="installReconBody">
                      <strong>
                        {idx + 1}. {item.title}
                      </strong>
                      <p>{item.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <footer className="installFooter">
              <Pill kind="ghost" onClick={() => setTheaterStage('done')}>
                跳过剧场，直接进向导
              </Pill>
              {theaterStage === 'prompt' ? (
                <Pill kind="solid" icon={<ArrowRight size={14} />} onClick={() => setTheaterStage('recon')}>
                  模拟 AI 按装机技能开始侦察
                </Pill>
              ) : (
                <div className="installActions">
                  <Pill kind="ghost" icon={<ArrowLeft size={14} />} onClick={() => setTheaterStage('prompt')}>
                    上一幕
                  </Pill>
                  <Pill kind="solid" icon={<ArrowRight size={14} />} onClick={() => setTheaterStage('done')}>
                    拉起 3 步图形化装机向导
                  </Pill>
                </div>
              )}
            </footer>
          </div>
        )}

        {editable && !showTheater && wizardStep === 'security' && (
          <div className="installBody">
            <div className="installSecurityHero" data-tone={hero.tone}>
              <div className="installHeroIcon" aria-hidden="true">
                {security.level === 'green' ? (
                  <ShieldCheck size={22} />
                ) : security.level === 'red' ? (
                  <ShieldAlert size={22} />
                ) : (
                  <AlertTriangle size={22} />
                )}
              </div>
              <div className="installHeroText">
                <div className="installHeroTitleRow">
                  <strong>{hero.title}</strong>
                  <HoverCard
                    label="静态安全体检说明"
                    content={
                      <div className="installHoverHint">
                        <strong>静态规则体检说明</strong>
                        <p>
                          安装前先扫描来源目录中的脚本与配置文件特征，帮助你决定是否继续；不代表对运行期行为做绝对保证。
                        </p>
                      </div>
                    }
                  >
                    <button type="button" className="installHelpBtn" aria-label="查看体检说明">
                      <HelpCircle size={14} />
                    </button>
                  </HoverCard>
                </div>
                <span className="installNote">
                  {security.tierCounts && security.findingCount > 0
                    ? `已扫描 ${security.scannedFiles} 个文件 · 高风险 ${security.tierCounts.high} · 需留意 ${security.tierCounts.medium} · 低风险常规 ${security.tierCounts.low}`
                    : `已扫描 ${security.scannedFiles} 个文件 · 共 ${security.findingCount} 条特征提醒`}
                </span>
              </div>
            </div>

            <div className="installCheckGrid" role="list" aria-label="六项安全体检分类">
              {buckets.map((bucket) => {
                const Icon = bucket.icon
                const hasRed = bucket.items.some((item) => item.severity === 'red')
                const hasItems = bucket.items.length > 0
                const hasNote = Boolean(bucket.note)
                const clickable = hasItems || hasNote
                const tone = hasRed ? 'error' : hasItems ? 'warning' : hasNote ? 'neutral' : 'success'

                return (
                  <div key={bucket.key} className="installCheckCard" data-tone={tone} role="listitem">
                    <div className="installCheckHead">
                      <span className="installCheckIcon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <div className="installCheckInfo">
                        <div className="installCheckTitleRow">
                          <strong>{bucket.title}</strong>
                          <HoverCard
                            label={bucket.title + ' 说明'}
                            content={
                              <div className="installHoverHint">
                                <strong>{bucket.title}</strong>
                                <p>{bucket.explain}</p>
                              </div>
                            }
                          >
                            <button type="button" className="installHelpBtn" aria-label={'解释：' + bucket.title}>
                              <HelpCircle size={13} />
                            </button>
                          </HoverCard>
                        </div>
                        <div className="installCheckBottom">
                          <span className="installCheckBadge" data-tone={tone}>
                            {hasRed ? (
                              <>
                                <XCircle size={13} />
                                {bucket.items.length} 处高危
                              </>
                            ) : hasItems ? (
                              <>
                                <AlertTriangle size={13} />
                                {bucket.items.length} 处提醒
                              </>
                            ) : hasNote ? (
                              <>
                                <HelpCircle size={13} />
                                待留意
                              </>
                            ) : (
                              <>
                                <CheckCircle2 size={13} />
                                未发现
                              </>
                            )}
                          </span>
                          {clickable && (
                            <button
                              type="button"
                              className="installDetailLink"
                              onClick={() => setModalBucketKey(bucket.key)}
                            >
                              查看详情
                              <ChevronRight size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {draft.preflight.blockers.length > 0 && (
              <div className="installNotice" data-tone="error" role="alert">
                <strong>当前存在环境阻断项，暂时无法安装</strong>
                <ul>
                  {draft.preflight.blockers.map((item) => (
                    <li key={item}>{plainText(item)}</li>
                  ))}
                </ul>
              </div>
            )}

            {draft.preflight.warnings.length > 0 && (
              <div className="installNotice" data-tone="warning">
                <strong>安装前提示</strong>
                <ul>
                  {draft.preflight.warnings.map((item) => (
                    <li key={item}>{plainText(item)}</li>
                  ))}
                </ul>
              </div>
            )}

            {needsConsent && (
              <label className="installCheck">
                <input
                  type="checkbox"
                  checked={riskAccepted}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setRiskAccepted(checked)
                    void save({ acceptRisk: checked })
                  }}
                />
                <span>
                  {security.level === 'red'
                    ? '我已阅读上述高危特征并了解风险，仍继续安装'
                    : '我已了解上述常规联网/脚本提醒，确认继续安装'}
                </span>
              </label>
            )}

            <footer className="installFooter">
              <Pill kind="ghost" disabled={busy !== ''} onClick={() => setAskCancel(true)}>
                放弃安装
              </Pill>
              <Pill
                kind="solid"
                icon={<ArrowRight size={14} />}
                disabled={!canPassStep1}
                onClick={() => void goStep('identity')}
              >
                没问题，下一步
              </Pill>
            </footer>
          </div>
        )}

        {editable && !showTheater && wizardStep === 'identity' && (
          <div className="installBody">
            <div className="installEditGuide">
              <Pencil size={13} aria-hidden="true" />
              <span>AI 已帮你填好默认信息，带铅笔或边框的区域都可以点击直接修改</span>
            </div>

            <div className="installNameplate" data-type={draft.plan.type}>
              <div className="installIconPickerWrap" ref={iconAnchorRef}>
                <button
                  type="button"
                  className="installIconTrigger"
                  title="点击更换软件图标或底色"
                  aria-label="更换软件图标"
                  aria-expanded={iconPopoverOpen}
                  aria-busy={iconUploading}
                  onClick={() => {
                    // 每次打开气泡都定位到当前已选图标所在的那一页。
                    if (!iconPopoverOpen) setIconPage(iconPageOf(currentName))
                    setIconPopoverOpen(!iconPopoverOpen)
                  }}
                >
                  <TypeIcon
                    type={draft.plan.type}
                    name={name}
                    id={draft.plan.id}
                    size="lg"
                    icon={currentIcon}
                    iconUrl={iconUrl}
                  />
                  <span className="installIconEditBadge" aria-hidden="true">
                    <Pencil size={11} />
                  </span>
                </button>
                {iconUploading ? (
                  <span className="installIconHint" data-busy="true" role="status">
                    <Loader2 size={12} className="installSpin anticon-spin" aria-hidden="true" />
                    正在上传图标…
                  </span>
                ) : (
                  <span className="installIconHint">点图标换样式</span>
                )}

                {iconPopoverOpen && (
                  <div className="installIconPopover" ref={iconPopoverRef} role="dialog" aria-label="选择软件图标">
                    <div className="installPopoverHead">
                      <div className="installPopoverTabs" role="tablist">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={iconTab === 'builtin'}
                          data-active={iconTab === 'builtin' ? 'true' : undefined}
                          onClick={() => setIconTab('builtin')}
                        >
                          内置图标 ({BUILTIN_ICON_NAMES.length})
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={iconTab === 'upload'}
                          data-active={iconTab === 'upload' ? 'true' : undefined}
                          onClick={() => setIconTab('upload')}
                        >
                          上传图片
                        </button>
                      </div>
                      <Flash token={saved}>已保存</Flash>
                    </div>

                    {iconTab === 'builtin' ? (
                      <div className="installPopoverBody">
                        <div className="installBaseDots" role="group" aria-label="图标底色">
                          <span className="installNote">底色</span>
                          {ICON_BASES.map((base) => (
                            <button
                              key={base}
                              type="button"
                              className="installBaseDot"
                              data-base={base}
                              title={ICON_BASE_LABELS[base]}
                              aria-label={'底色：' + ICON_BASE_LABELS[base]}
                              aria-pressed={currentIcon?.kind === 'builtin' && currentIcon.base === base}
                              data-selected={
                                currentIcon?.kind === 'builtin' && currentIcon.base === base ? 'true' : undefined
                              }
                              onClick={() => {
                                setPickerHex('')
                                void chooseIcon(currentName, base)
                              }}
                            />
                          ))}
                          <label
                            className="installColorPick"
                            data-selected={isHexIconBase(previewBase) ? 'true' : undefined}
                            title={isHexIconBase(previewBase) ? '自选底色 ' + previewBase : '自选底色'}
                          >
                            <input
                              type="color"
                              className="installColorInput"
                              aria-label="自选底色"
                              value={pickerValue}
                              onInput={(event) => previewCustomBase(event.currentTarget.value)}
                              onChange={(event) => previewCustomBase(event.currentTarget.value)}
                            />
                          </label>
                        </div>
                        <div
                          className="installIconGrid"
                          role="group"
                          aria-label={'内置图标 第 ' + (iconPage + 1) + ' 页'}
                        >
                          {pageIcons.map((item) => (
                            <button
                              key={item}
                              type="button"
                              className="installIconOption"
                              title={BUILTIN_ICON_LABELS[item]}
                              aria-label={'图标：' + BUILTIN_ICON_LABELS[item]}
                              aria-pressed={currentIcon?.kind === 'builtin' && currentIcon.name === item}
                              data-selected={
                                currentIcon?.kind === 'builtin' && currentIcon.name === item ? 'true' : undefined
                              }
                              onClick={() => void chooseIcon(item, previewBase)}
                            >
                              <TypeIcon
                                type={draft.plan.type}
                                icon={{ kind: 'builtin', name: item, base: previewBase }}
                              />
                            </button>
                          ))}
                        </div>
                        <div className="installIconPager" role="group" aria-label="图标分页">
                          <button
                            type="button"
                            className="installIconPagerBtn"
                            aria-label="上一页"
                            disabled={iconPage === 0}
                            onClick={() => setIconPage((page) => Math.max(0, page - 1))}
                          >
                            <ChevronLeft size={14} aria-hidden="true" />
                          </button>
                          {ICON_PAGES.map((index) => (
                            <button
                              key={index}
                              type="button"
                              className="installIconPagerBtn"
                              data-active={iconPage === index ? 'true' : undefined}
                              aria-label={'第 ' + (index + 1) + ' 页'}
                              aria-current={iconPage === index ? 'page' : undefined}
                              onClick={() => setIconPage(index)}
                            >
                              {index + 1}
                            </button>
                          ))}
                          <button
                            type="button"
                            className="installIconPagerBtn"
                            aria-label="下一页"
                            disabled={iconPage === ICON_PAGES.length - 1}
                            onClick={() => setIconPage((page) => Math.min(ICON_PAGES.length - 1, page + 1))}
                          >
                            <ChevronRight size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="installPopoverBody">
                        <div className="installActions">
                          <Pill
                            kind="outline"
                            icon={<PackagePlus size={13} />}
                            disabled={demo || busy !== ''}
                            loading={busy === 'icon'}
                            onClick={() => void pickIconFile()}
                          >
                            选择本地图片
                          </Pill>
                          {currentIcon?.kind === 'custom' && (
                            <Pill
                              kind="ghost"
                              icon={<RotateCcw size={13} />}
                              disabled={busy !== ''}
                              onClick={() => void clearIcon()}
                            >
                              恢复默认
                            </Pill>
                          )}
                        </div>
                        <span className="installNote">
                          {iconUploading
                            ? '正在上传图标…'
                            : demo
                              ? '演示模式不能上传本地文件；本机使用时支持 PNG / JPG / SVG / ICO（512 KB 内）'
                              : '支持 PNG / JPG / SVG / ICO，不超过 512 KB'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="installNameplateInfo">
                <div className="installFieldTagRow">
                  <label className="installFieldTag" htmlFor="install-name">
                    软件名称（可修改）
                  </label>
                  <span className="installTypePill">{TYPE_TITLES[draft.plan.type]}</span>
                </div>
                <div className="installEditableWrap">
                  <input
                    id="install-name"
                    className="installEditableTitle"
                    value={name}
                    maxLength={NAME_MAX}
                    placeholder="给软件起个好记的名字"
                    onChange={(event) => setName(event.target.value)}
                    onBlur={() => void commitName()}
                  />
                  <Pencil size={13} className="installEditPen" aria-hidden="true" />
                </div>

                <label className="installFieldTag" htmlFor="install-desc">
                  用途简介（可修改）
                </label>
                <div className="installEditableWrap">
                  <textarea
                    id="install-desc"
                    className="installEditableDesc"
                    value={description}
                    rows={2}
                    maxLength={DESC_MAX}
                    placeholder="一句话说明这个工具是干嘛的"
                    onChange={(event) => setDescription(event.target.value)}
                    onBlur={() => void commitDescription()}
                  />
                  <Pencil size={13} className="installEditPen" aria-hidden="true" />
                </div>
              </div>
            </div>

            <div className="installLocationList">
              <div className="installLocationCard" data-readonly="true">
                <div className="installLocHead">
                  <span className="installLocIcon" aria-hidden="true">
                    <FolderLock size={16} />
                  </span>
                  <div className="installLocTitle">
                    <strong>程序安装位置（统一托管，不可单改）</strong>
                    <HoverCard
                      label="为什么程序安装位置统一管理"
                      content={
                        <div className="installHoverHint">
                          <strong>为什么统一放在托管目录？</strong>
                          <p>
                            把程序本体和依赖统一收在托管文件夹，才能保证一键启停、准确统计磁盘占用，并在卸载时整包移入回收站不留垃圾。
                          </p>
                          <p>如需更改所有软件的总位置，可在「设置 → 文件与存储」调整。</p>
                        </div>
                      }
                    >
                      <button type="button" className="installHelpBtn" aria-label="查看托管目录说明">
                        <HelpCircle size={14} />
                      </button>
                    </HoverCard>
                  </div>
                  <span className="installLocTag">整包卸载进回收站</span>
                </div>
                <div className="installMono">{draft.targets.cage}</div>
              </div>

              <div className="installLocationCard" data-muted={!draft.dataDir.support.supported ? 'true' : undefined}>
                <div className="installLocHead">
                  <span className="installLocIcon" data-tone="teal" aria-hidden="true">
                    <Database size={16} />
                  </span>
                  <div className="installLocTitle">
                    <strong>我的数据目录{draft.dataDir.support.supported ? '（可自选）' : ''}</strong>
                    <HoverCard
                      label="数据目录与接线说明"
                      content={
                        <div className="installHoverHint">
                          <strong>我的数据存在哪</strong>
                          <p>
                            {draft.dataDir.support.supported
                              ? draft.dataDir.support.via === 'env' && draft.dataDir.wiring.envKey
                                ? `已探测到软件通过环境变量 ${draft.dataDir.wiring.envKey} 读取数据路径；自定义目录在卸载时默认完整保留不动。`
                                : draft.dataDir.support.via === 'arg' && draft.dataDir.wiring.arg
                                  ? `启动时会附带参数 ${draft.dataDir.wiring.arg.join(' ')}；自定义目录在卸载时默认完整保留不动。`
                                  : '自定义数据目录在卸载时默认完整保留不动。'
                              : plainText(draft.dataDir.support.evidence) ||
                                '软件未提供外迁配置，数据放在程序自己的 data 目录内。'}
                          </p>
                        </div>
                      }
                    >
                      <button type="button" className="installHelpBtn" aria-label="查看数据目录说明">
                        <HelpCircle size={14} />
                      </button>
                    </HoverCard>
                  </div>
                  {draft.dataDir.support.supported && (
                    <div className="installLocActions">
                      <Pill
                        kind="soft"
                        disabled={!repository.pickDirectory || busy !== ''}
                        loading={busy === 'pick'}
                        onClick={() => void pickDataDir()}
                      >
                        选择文件夹
                      </Pill>
                      {draft.dataDir.mode === 'custom' && (
                        <Pill
                          kind="ghost"
                          icon={<RotateCcw size={13} />}
                          disabled={busy !== ''}
                          onClick={() => void save({ dataDir: { mode: 'default' } }, 'saved')}
                        >
                          恢复默认
                        </Pill>
                      )}
                    </div>
                  )}
                </div>

                {draft.dataDir.support.supported ? (
                  <input
                    id="install-data"
                    className="installInput"
                    aria-label="我的数据目录"
                    value={dataPath}
                    onChange={(event) => setDataPath(event.target.value)}
                    onBlur={() => void commitDataPath()}
                  />
                ) : (
                  <div className="installNote">
                    该软件把数据位置写死在程序内部，只能放在默认位置：{draft.targets.dataDir}
                  </div>
                )}
              </div>
            </div>

            <label className="installSwitchRow">
              <input
                type="checkbox"
                checked={draft.plan.shortcut}
                disabled={busy !== ''}
                onChange={(event) => void save({ shortcut: event.target.checked })}
              />
              <span>安装完成后在桌面生成一键启动快捷方式</span>
            </label>

            <footer className="installFooter">
              <Pill
                kind="ghost"
                icon={<ArrowLeft size={14} />}
                disabled={busy !== ''}
                onClick={() => setWizardStep('security')}
              >
                上一步
              </Pill>
              <Pill
                kind="solid"
                icon={<ArrowRight size={14} />}
                onClick={() => void goStep(hasParams ? 'params' : 'confirm')}
              >
                下一步
              </Pill>
            </footer>
          </div>
        )}

        {editable && !showTheater && wizardStep === 'params' && hasParams && (
          <div className="installBody">
            <div className="installSecurityHero" data-tone="info">
              <div className="installHeroIcon" aria-hidden="true">
                <SlidersHorizontal size={20} />
              </div>
              <div className="installHeroText">
                <strong>检测到 {draft.plan.params.length} 项可自定义的常用设置</strong>
                <span className="installNote">
                  已按装机推荐默认值填好，你可以现在直接修改，也可以直接下一步（装好后随时能在软件详情里改）。
                </span>
              </div>
            </div>

            <div className="installParamList">
              {draft.plan.params.map((param) => {
                const value = paramDraft[param.key]
                const rowError = paramErrors[param.key] ?? ''
                const modified = param.type !== 'secret' && value !== defaultParamValues[param.key]
                const secretConfigured = param.type === 'secret' && draft.configuredSecrets?.[param.key] === true
                const secretEditing = secretEditor[param.key] === true
                const secretError = secretErrors[param.key] ?? ''
                return (
                  <div key={param.key} className="installParamRow" data-error={rowError || undefined}>
                    <div className="installParamInfo">
                      <div className="installParamTitleRow">
                        <strong>{param.label}</strong>
                        <HoverCard
                          label={`${param.label}说明`}
                          content={
                            <div className="installHoverHint">
                              <strong>{param.label}</strong>
                              <p>{param.desc || '装好后可在「软件详情 → 参数与配置」中按需修改。'}</p>
                              <span className="installParamMeta">{paramPreviewMeta(param)}</span>
                            </div>
                          }
                        >
                          <button type="button" className="installHelpBtn" aria-label={`查看「${param.label}」说明`}>
                            <HelpCircle size={14} />
                          </button>
                        </HoverCard>
                        {param.required === true && <span className="installParamRequired">启动前必填</span>}
                        {modified && <span className="installParamModified">已修改</span>}
                      </div>
                      {param.required === true && (
                        <span className="installParamRequiredHint">
                          该软件启动前需要配置该项，未填写可能导致安装验收或启动失败。
                        </span>
                      )}
                    </div>

                    <div className="installParamControl">
                      {param.type === 'select' && (
                        <select
                          className="installSelect"
                          aria-label={param.label}
                          value={typeof value === 'string' ? value : ''}
                          disabled={busy !== ''}
                          onChange={(event) => {
                            const nextVal = event.target.value
                            setParamDraft((prev) => ({ ...prev, [param.key]: nextVal }))
                            void commitParamValue(param, nextVal)
                          }}
                        >
                          {(param.options ?? []).map(([optVal, optLabel]) => (
                            <option key={optVal} value={optVal}>
                              {optLabel}
                            </option>
                          ))}
                        </select>
                      )}

                      {param.type === 'number' && (
                        <div className="installNumberWrap">
                          <input
                            type="number"
                            className="installInput installNumberInput"
                            aria-label={param.label}
                            value={typeof value === 'number' && Number.isFinite(value) ? value : ''}
                            min={param.min}
                            max={param.max}
                            step={param.step ?? 1}
                            disabled={busy !== ''}
                            onChange={(event) => {
                              const raw = event.target.value
                              const nextVal = raw === '' ? Number.NaN : Number(raw)
                              setParamDraft((prev) => ({ ...prev, [param.key]: nextVal }))
                              setParamErrors((prev) => ({
                                ...prev,
                                [param.key]: validateSingleParam(param, nextVal),
                              }))
                            }}
                            onBlur={() => {
                              if (paramDraft[param.key] !== undefined) {
                                void commitParamValue(param, paramDraft[param.key])
                              }
                            }}
                          />
                          {param.unit && <span className="installUnit">{param.unit}</span>}
                        </div>
                      )}

                      {param.type === 'switch' && (
                        <label className="installSwitchRow">
                          <input
                            type="checkbox"
                            checked={value === true}
                            disabled={busy !== ''}
                            onChange={(event) => {
                              const checked = event.target.checked
                              setParamDraft((prev) => ({ ...prev, [param.key]: checked }))
                              void commitParamValue(param, checked)
                            }}
                          />
                          <span>{value === true ? '已开启' : '已关闭'}</span>
                        </label>
                      )}

                      {(param.type === 'text' || param.type === 'path') && (
                        <input
                          type="text"
                          className="installInput"
                          aria-label={param.label}
                          value={typeof value === 'string' ? value : ''}
                          placeholder={param.type === 'path' ? '填写文件夹路径' : '输入默认值'}
                          disabled={busy !== ''}
                          onChange={(event) => {
                            const nextVal = event.target.value
                            setParamDraft((prev) => ({ ...prev, [param.key]: nextVal }))
                          }}
                          onBlur={() => {
                            if (paramDraft[param.key] !== undefined) {
                              void commitParamValue(param, paramDraft[param.key])
                            }
                          }}
                        />
                      )}

                      {param.type === 'secret' && (
                        <div className="installSecret">
                          <div className="installSecretNote">
                            <PillStatus tone={secretConfigured ? 'success' : 'neutral'}>
                              <KeyRound size={12} aria-hidden="true" />
                              {secretConfigured ? '已配置 ••••••' : '未配置'}
                            </PillStatus>
                            {secretWritable ? (
                              <>
                                <Pill
                                  kind="outline"
                                  disabled={secretBusy !== ''}
                                  onClick={() =>
                                    setSecretEditor((prev) => ({ ...prev, [param.key]: !prev[param.key] }))
                                  }
                                >
                                  {secretEditing ? '收起' : secretConfigured ? '重新填写' : '填写'}
                                </Pill>
                                <Pill
                                  kind="ghost"
                                  disabled={secretBusy !== '' || !secretConfigured}
                                  onClick={() => void clearSecret(param)}
                                >
                                  清空
                                </Pill>
                              </>
                            ) : (
                              <span>装好后在软件详情填写</span>
                            )}
                          </div>
                          {secretWritable && secretEditing && (
                            <div className="installSecretEditor">
                              <input
                                type="password"
                                className="installInput"
                                aria-label={param.label + ' 的密钥'}
                                value={secretValue[param.key] ?? ''}
                                placeholder="粘贴密钥，保存后不再回显"
                                autoComplete="off"
                                disabled={secretBusy !== ''}
                                onChange={(event) => {
                                  const nextVal = event.target.value
                                  setSecretValue((prev) => ({ ...prev, [param.key]: nextVal }))
                                  setSecretErrors((prev) => ({ ...prev, [param.key]: '' }))
                                }}
                              />
                              <div className="installActions">
                                <Pill
                                  kind="soft"
                                  disabled={secretBusy !== ''}
                                  loading={secretBusy === param.key}
                                  onClick={() => void saveSecret(param)}
                                >
                                  保存密钥
                                </Pill>
                                <Pill
                                  kind="ghost"
                                  disabled={secretBusy !== ''}
                                  onClick={() => {
                                    setSecretEditor((prev) => ({ ...prev, [param.key]: false }))
                                    setSecretValue((prev) => ({ ...prev, [param.key]: '' }))
                                    setSecretErrors((prev) => ({ ...prev, [param.key]: '' }))
                                  }}
                                >
                                  取消
                                </Pill>
                              </div>
                            </div>
                          )}
                          <span className="installNote">
                            密钥仅保存于本机独立暂存/笼内 .env，不会写入说明书或日志。
                          </span>
                          {secretError && <p className="installError">{secretError}</p>}
                        </div>
                      )}

                      {rowError && <p className="installError">{rowError}</p>}
                    </div>
                  </div>
                )
              })}
            </div>

            <footer className="installFooter">
              <div className="installActions">
                <Pill
                  kind="ghost"
                  icon={<ArrowLeft size={14} />}
                  disabled={busy !== ''}
                  onClick={() => setWizardStep('identity')}
                >
                  上一步
                </Pill>
                {modifiedParamCount > 0 && (
                  <Pill
                    kind="ghost"
                    icon={<RotateCcw size={13} />}
                    disabled={busy !== ''}
                    onClick={() => void resetParamsToDefault()}
                  >
                    恢复推荐默认
                  </Pill>
                )}
              </div>
              <Pill kind="solid" icon={<ArrowRight size={14} />} onClick={() => void nextFromParams()}>
                下一步
              </Pill>
            </footer>
          </div>
        )}

        {editable && !showTheater && wizardStep === 'confirm' && (
          <div className="installBody">
            <div className="installSummaryCard">
              <TypeIcon
                type={draft.plan.type}
                name={name}
                id={draft.plan.id}
                size="lg"
                icon={currentIcon}
                iconUrl={iconUrl}
              />
              <div className="installSummaryMeta">
                <strong>{name.trim() || draft.plan.name}</strong>
                <span>
                  {TYPE_TITLES[draft.plan.type]} · {draft.plan.shortcut ? '会生成桌面快捷方式' : '不生成桌面快捷方式'}
                </span>
              </div>
              <PillStatus
                tone={
                  security.level === 'red'
                    ? 'danger'
                    : security.level === 'yellow'
                      ? 'warning'
                      : security.level === 'unknown'
                        ? 'neutral'
                        : 'success'
                }
              >
                {security.level === 'red'
                  ? '高危已确认'
                  : security.level === 'yellow'
                    ? '有提醒已阅'
                    : security.level === 'unknown'
                      ? '未完成静态扫描'
                      : '体检通过'}
              </PillStatus>
            </div>

            <dl className="installConfirmFacts">
              <div>
                <dt>程序放到</dt>
                <dd className="installMono">{draft.targets.cage}</dd>
              </div>
              <div>
                <dt>数据放到</dt>
                <dd className="installMono">{dataPath.trim() || draft.targets.dataDir}</dd>
              </div>
              {hasParams && (
                <div>
                  <dt>常用设置</dt>
                  <dd className="installNote">
                    {modifiedParamCount > 0
                      ? `共 ${draft.plan.params.length} 项（已修改 ${modifiedParamCount} 项，装好后仍可随时调整）`
                      : `共 ${draft.plan.params.length} 项（全部使用推荐默认，装好后仍可随时调整）`}
                  </dd>
                </div>
              )}
            </dl>

            <div className="installDepsBox">
              <div className="installDepsTitle">
                <TerminalSquare size={15} aria-hidden="true" />
                <strong>安装时将执行的依赖命令</strong>
              </div>
              {draft.dependencyPreview.available ? (
                draft.dependencyPreview.plans.length > 0 ? (
                  <ul className="installDepsList">
                    {draft.dependencyPreview.plans.map((plan, index) => (
                      <li key={index}>
                        <span className="installMono">{plan.command}</span>
                        <span className="installNote">目录：{plan.cwd}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="installNote">无需额外安装依赖</span>
                )
              ) : (
                <span className="installNote">
                  {plainText(draft.dependencyPreview.reason ?? '解包后自动扫描依赖并写进日志')}
                </span>
              )}
            </div>

            {askMissingSecrets && missingRequiredSecrets.length > 0 && (
              <div
                className="installNotice"
                data-tone="warning"
                role="dialog"
                aria-modal="true"
                aria-label={`还有 ${missingRequiredSecrets.length} 项启动前必填密钥未填写`}
              >
                <strong>还有 {missingRequiredSecrets.length} 项启动前必填密钥未填写</strong>
                <p>以下参数为该软件启动前必填项，未填写可能导致安装验收或启动失败：</p>
                <ul>
                  {missingRequiredSecrets.map((param) => (
                    <li key={param.key}>{param.label}</li>
                  ))}
                </ul>
                <div className="installActions">
                  <Pill
                    kind="solid"
                    autoFocus
                    onClick={() => {
                      setAskMissingSecrets(false)
                      setWizardStep('params')
                    }}
                  >
                    去填写
                  </Pill>
                  <Pill
                    kind="outline"
                    onClick={() => {
                      setAskMissingSecrets(false)
                      void confirm()
                    }}
                  >
                    仍继续安装
                  </Pill>
                </div>
              </div>
            )}

            <footer className="installFooter">
              <Pill
                kind="ghost"
                icon={<ArrowLeft size={14} />}
                disabled={busy !== ''}
                onClick={() => setWizardStep(hasParams ? 'params' : 'identity')}
              >
                返回修改
              </Pill>
              <Pill
                kind="solid"
                disabled={confirmDisabled}
                loading={busy === 'confirm'}
                onClick={() => {
                  if (missingRequiredSecrets.length > 0) {
                    setAskMissingSecrets(true)
                    return
                  }
                  setAskMissingSecrets(false)
                  void confirm()
                }}
              >
                确认并开始安装
              </Pill>
            </footer>
          </div>
        )}

        {draft.status === 'installing' && (
          <div className="installBody">
            <div className="installSummaryCard installInstallingCard">
              <TypeIcon
                type={draft.plan.type}
                name={draft.plan.name}
                id={draft.plan.id}
                size="lg"
                icon={currentIcon}
                iconUrl={iconUrl}
              />
              <div className="installSummaryMeta">
                <strong className="installInstallingTitle">
                  <Loader2 size={16} className="installSpin anticon-spin" aria-hidden="true" />
                  <span>正在安装「{draft.plan.name}」</span>
                  <span className="installElapsed">已用 {elapsedSec} 秒</span>
                </strong>
                <span>{plainText(draft.progress.message || '正在处理中，请稍候…')}</span>
                {elapsedSec >= 15 && (
                  <span className="installNote">
                    正在下载或安装依赖，网速较慢时可能需要 1～2 分钟，后台正在持续推进，请稍候…
                  </span>
                )}
              </div>
              <div className="installProgressBar" aria-hidden="true">
                <i style={{ width: `${Math.min(96, Math.max(8, step * 25 + 8 + (elapsedSec % 12) * 1.3))}%` }} />
              </div>
            </div>
            <ol className="installSteps">
              {PHASES.map((item, index) => (
                <li
                  key={item.phase}
                  data-state={index < step ? 'done' : index === step ? 'active' : 'todo'}
                  aria-current={index === step ? 'step' : undefined}
                >
                  <span className="installStepNum" aria-hidden="true">
                    {index + 1}
                  </span>
                  {item.title}
                </li>
              ))}
            </ol>
            <div className="installBgHint">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                安装由本机后台服务独立运行，即使暂时关闭此页面或退出 AI
                助手也不会中断；稍后重新打开面板即可继续查看进度。
              </span>
            </div>
          </div>
        )}

        {draft.status === 'installed' && draft.result && (
          <div className="installBody">
            <div className="installSecurityHero" data-tone="success">
              <div className="installHeroIcon" aria-hidden="true">
                <PackageCheck size={22} />
              </div>
              <div className="installHeroText">
                <strong>「{draft.plan.name}」已安装完成</strong>
                <span className="installNote">
                  {(draft.result.verification as { executed?: boolean; note?: string } | null)?.executed === false
                    ? ((draft.result.verification as { note?: string }).note ??
                      '安装已完成，启动条件检查通过，尚未执行实际任务')
                    : '已纳入 AgentTrace 托管台账，可随时一键启停或安全卸载'}
                </span>
              </div>
            </div>
            <dl className="installConfirmFacts">
              {(() => {
                const guide = usageGuideFor({
                  type: draft.plan.type,
                  usageHint: draft.plan.usageHint,
                  url: draft.result.handover.url,
                })
                return (
                  <>
                    <div>
                      <dt>软件文件夹</dt>
                      <dd className="installMono">{draft.targets.cage}</dd>
                    </div>
                    <div>
                      <dt>数据目录</dt>
                      <dd className="installMono">{draft.result.handover.dataDir}</dd>
                    </div>
                    <div>
                      <dt>安装日志</dt>
                      <dd className="installMono">{draft.result.handover.logFile}</dd>
                    </div>
                    <div>
                      <dt>访问地址</dt>
                      <dd className="installMono">
                        {draft.result.handover.url ?? '无网页地址（请按下方「使用方式」打开或查看产出）'}
                      </dd>
                    </div>
                    {guide && (
                      <div>
                        <dt>使用方式</dt>
                        <dd>{guide}</dd>
                      </div>
                    )}
                  </>
                )
              })()}
            </dl>
            <footer className="installFooter">
              <Pill
                kind="outline"
                onClick={() => store.openAppDetail(draft.result?.appId ?? '', { title: draft.plan.name })}
              >
                查看详情
              </Pill>
              <div className="installActions">
                <Pill kind="outline" icon={<Box size={14} />} onClick={() => void navigate('/apps?view=office')}>
                  去 3D 办公室看看
                </Pill>
                <Pill kind="solid" onClick={() => void navigate('/apps')}>
                  去我的软件
                </Pill>
              </div>
            </footer>
          </div>
        )}

        {draft.status === 'failed' && (
          <div className="installBody">
            <PillStatus tone="danger">安装没有成功</PillStatus>
            <p className="installNote">{plainText(draft.error?.message ?? '安装中途出错了')}</p>
            {draft.error?.code && <span className="installMono">错误码：{draft.error.code}</span>}
            {rollbackFailed ? (
              <p className="installError">
                自动回滚没有完成：{rollback?.recycleError?.message ?? '请手动核对安装目录'}。目录：{draft.targets.cage}
              </p>
            ) : rollback ? (
              <p className="installNote">已自动回滚，电脑里没有留下半成品。</p>
            ) : null}
            {failureLogLines.length > 0 && (
              <details className="installLog">
                <summary>查看安装日志尾部（{failureLogLines.length} 行）</summary>
                <pre className="installLogPre">{failureLogLines.join('\n')}</pre>
              </details>
            )}
            <footer className="installFooter">
              <Pill kind="ghost" onClick={() => void navigate('/apps')}>
                返回
              </Pill>
              <div className="installActions">
                <Flash token={copiedPrompt}>已复制给 AI</Flash>
                <Pill
                  kind="outline"
                  icon={<Copy size={14} />}
                  onClick={() => {
                    void copyText(buildInstallFailurePrompt(draft, failureLogLines)).then((ok) => {
                      if (ok) bumpCopiedPrompt()
                      else setError('浏览器拒绝了复制，请手动展开日志复制给 AI')
                    })
                  }}
                >
                  复制报错给 AI
                </Pill>
                <Pill kind="outline" disabled={busy !== ''} onClick={() => void load()}>
                  重新读取
                </Pill>
                <Pill
                  kind="solid"
                  disabled={busy !== '' || rollbackFailed}
                  loading={busy === 'retry'}
                  onClick={() => void retryInstall()}
                >
                  重试安装
                </Pill>
              </div>
            </footer>
          </div>
        )}

        {(draft.status === 'expired' || draft.status === 'cancelled') && (
          <div className="installBody">
            <PillStatus tone="neutral">{draft.status === 'expired' ? '方案已过期' : '方案已取消'}</PillStatus>
            <p className="installNote">
              {draft.status === 'expired'
                ? '超过 30 分钟没有确认，这个方案自动失效了，电脑里什么都没装。'
                : '这个方案已经取消，电脑里什么都没装。'}
            </p>
            <footer className="installFooter">
              <Pill kind="outline" onClick={() => void navigate('/apps')}>
                返回我的软件
              </Pill>
            </footer>
          </div>
        )}

        {askCancel && (
          <div className="installNotice" data-tone="error" role="alertdialog" aria-label="放弃这个装机方案？">
            <strong>放弃这个装机方案？</strong>
            <p>放弃后 AI 提交的方案会被丢弃，你的电脑里不会安装任何东西。</p>
            <div className="installActions">
              <Pill kind="ghost" autoFocus disabled={busy === 'cancel'} onClick={() => setAskCancel(false)}>
                继续核对
              </Pill>
              <Pill kind="solid" loading={busy === 'cancel'} onClick={() => void cancel()}>
                确认放弃
              </Pill>
            </div>
          </div>
        )}
      </section>

      {protocolOpen &&
        createPortal(
          <div data-astra-page="/install">
            <div
              className="installModalBackdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) setProtocolOpen(false)
              }}
            >
              <div
                className="installModalCard installProtocolModal"
                role="dialog"
                aria-modal="true"
                aria-label="AgentTrace 三层协作架构与协议演示"
              >
                <header className="installModalHead">
                  <div className="installModalTitle">
                    <strong>AgentTrace 三层协作架构与协议演示</strong>
                    <p>展示装机技能（Skill）、12 个 MCP 协作接口与确定性守护引擎的完整分工边界。</p>
                  </div>
                  <button
                    type="button"
                    className="installHelpBtn"
                    aria-label="关闭弹窗"
                    onClick={() => setProtocolOpen(false)}
                  >
                    <X size={16} />
                  </button>
                </header>
                <div className="installPopoverTabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={protocolTab === 'skill'}
                    data-active={protocolTab === 'skill' ? 'true' : undefined}
                    onClick={() => setProtocolTab('skill')}
                  >
                    1. Skill 装机规范内容
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={protocolTab === 'mcp'}
                    data-active={protocolTab === 'mcp' ? 'true' : undefined}
                    onClick={() => setProtocolTab('mcp')}
                  >
                    2. MCP 接口与作用（12 个）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={protocolTab === 'pipeline'}
                    data-active={protocolTab === 'pipeline' ? 'true' : undefined}
                    onClick={() => setProtocolTab('pipeline')}
                  >
                    3. 确定性守护引擎
                  </button>
                </div>
                <div className="installModalBody">
                  {protocolTab === 'skill' && (
                    <article className="installMdDoc" aria-label="装机技能 SKILL.md 原文">
                      {parsedSkill.meta && (parsedSkill.meta.name || parsedSkill.meta.description) && (
                        <div className="installMdMeta">
                          {parsedSkill.meta.name && <span className="installMdMetaTag">{parsedSkill.meta.name}</span>}
                          {parsedSkill.meta.description && <p>{parsedSkill.meta.description}</p>}
                        </div>
                      )}
                      {parsedSkill.blocks.map((block, idx) => {
                        if (block.kind === 'hr') return <hr key={idx} className="installMdHr" />
                        if (block.kind === 'h1') {
                          return (
                            <h3 key={idx} className="installMdH1">
                              {renderInlineMd(block.text)}
                            </h3>
                          )
                        }
                        if (block.kind === 'h2') {
                          return (
                            <h4 key={idx} className="installMdH2">
                              {renderInlineMd(block.text)}
                            </h4>
                          )
                        }
                        if (block.kind === 'h3') {
                          return (
                            <h5 key={idx} className="installMdH3">
                              {renderInlineMd(block.text)}
                            </h5>
                          )
                        }
                        if (block.kind === 'p') {
                          return (
                            <p key={idx} className="installMdP">
                              {renderInlineMd(block.text)}
                            </p>
                          )
                        }
                        if (block.kind === 'ul') {
                          return (
                            <ul key={idx} className="installMdList">
                              {block.items.map((item, j) => (
                                <li key={j}>{renderInlineMd(item)}</li>
                              ))}
                            </ul>
                          )
                        }
                        if (block.kind === 'ol') {
                          return (
                            <ol key={idx} className="installMdList">
                              {block.items.map((item, j) => (
                                <li key={j}>{renderInlineMd(item)}</li>
                              ))}
                            </ol>
                          )
                        }
                        if (block.kind === 'checklist') {
                          return (
                            <ul key={idx} className="installMdCheckList">
                              {block.items.map((item, j) => (
                                <li key={j}>
                                  <CheckCircle2 size={14} aria-hidden="true" />
                                  <span>{renderInlineMd(item.text)}</span>
                                </li>
                              ))}
                            </ul>
                          )
                        }
                        if (block.kind === 'table') {
                          return (
                            <div key={idx} className="installMdTableWrap">
                              <table className="installMdTable">
                                <thead>
                                  <tr>
                                    {block.headers.map((head, j) => (
                                      <th key={j}>{renderInlineMd(head)}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {block.rows.map((row, r) => (
                                    <tr key={r}>
                                      {row.map((cell, c) => (
                                        <td key={c}>{renderInlineMd(cell)}</td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )
                        }
                        return null
                      })}
                    </article>
                  )}
                  {protocolTab === 'mcp' && (
                    <div className="installProtoStack">
                      {MCP_TOOLS_GROUPS.map((group) => (
                        <div key={group.group} className="installProtoBlock">
                          <div className="installProtoGroupHead">
                            <strong>{group.group}</strong>
                            <Status tone={group.tone}>{group.badge}</Status>
                          </div>
                          <div className="installProtoToolList">
                            {group.tools.map((tool) => (
                              <div key={tool.name} className="installProtoToolRow">
                                <code>{tool.name}</code>
                                <span>{tool.role}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="installProtoBlock" data-tone="warn">
                        <strong>服务端硬拦截（以下操作 AI 调用一律 403 拒绝）</strong>
                        <div className="installProtoPills">
                          {MCP_FORBIDDEN_ACTIONS.map((item) => (
                            <span key={item} className="installProtoPill" data-tone="warn">
                              {item}
                            </span>
                          ))}
                        </div>
                      </div>
                      <details className="installProtoPayloadFold">
                        <summary>查看本次演示装机 MCP 调用载荷（JSON 示例）</summary>
                        <pre className="installProtocolPre">{JSON.stringify(DEMO_MCP_PAYLOAD, null, 2)}</pre>
                      </details>
                    </div>
                  )}
                  {protocolTab === 'pipeline' && (
                    <ul className="installFindingList">
                      {DAEMON_CLOSED_LOOP.map((stage) => (
                        <li key={stage.step}>
                          <strong>{stage.step}</strong>
                          <span>{stage.desc}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <footer className="installModalFoot">
                  <Pill kind="solid" onClick={() => setProtocolOpen(false)}>
                    关闭
                  </Pill>
                </footer>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {activeBucket &&
        createPortal(
          <div data-astra-page="/install">
            <div
              className="installModalBackdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) setModalBucketKey(null)
              }}
            >
              <div
                className="installModalCard"
                role="dialog"
                aria-modal="true"
                aria-label={activeBucket.title + ' 详情'}
              >
                <header className="installModalHead">
                  <div className="installModalTitle">
                    <strong>{activeBucket.title}</strong>
                    <p>{activeBucket.explain}</p>
                  </div>
                  <button
                    type="button"
                    className="installHelpBtn"
                    aria-label="关闭弹窗"
                    onClick={() => setModalBucketKey(null)}
                  >
                    <X size={16} />
                  </button>
                </header>
                <div className="installModalBody">
                  {activeBucket.note && <p className="installNote">{activeBucket.note}</p>}
                  {activeBucket.items.length > 0 &&
                    (() => {
                      const highItems = activeBucket.items.filter((item) => item.riskTier === 'high')
                      const mediumItems = activeBucket.items.filter((item) => item.riskTier === 'medium')
                      const lowItems = activeBucket.items.filter((item) => item.riskTier === 'low')
                      const primaryItems = [...highItems, ...mediumItems]
                      return (
                        <>
                          <div className="installTierSummary" aria-label="风险等级统计">
                            <span className="installTierChip" data-tier="high">
                              高风险 {highItems.length} 处
                            </span>
                            <span className="installTierChip" data-tier="medium">
                              需留意意图 {mediumItems.length} 处
                            </span>
                            <span className="installTierChip" data-tier="low">
                              低风险常规 {lowItems.length} 处
                            </span>
                          </div>
                          {primaryItems.length > 0 ? (
                            <ul className="installFindingList">
                              {primaryItems.map((item, idx) => renderFindingItem(item, idx))}
                            </ul>
                          ) : (
                            <p className="installNote">
                              当前分类未发现高危或不明意图操作，以下均为软件常见的常规行为。
                            </p>
                          )}
                          {lowItems.length > 0 && (
                            <details
                              className="installLowGroup"
                              open={primaryItems.length === 0 && lowItems.length <= 3}
                            >
                              <summary>
                                展开查看 {lowItems.length} 条低风险常规操作（如访问本机服务、调用本地接口等）
                              </summary>
                              <ul className="installFindingList">
                                {lowItems.map((item, idx) => renderFindingItem(item, idx))}
                              </ul>
                            </details>
                          )}
                        </>
                      )
                    })()}
                </div>
                <footer className="installModalFoot">
                  <Pill kind="solid" onClick={() => setModalBucketKey(null)}>
                    我知道了
                  </Pill>
                </footer>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
