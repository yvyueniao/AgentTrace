import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  Archive,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  FolderCog,
  FolderOpen,
  Hand,
  Home,
  Link2,
  Lock,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react'
import { Status } from '../../components/primitives/ui'
import { ErrorDetail, Hint, HoverCard, RowError } from '../../components/overlays/hint'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Flash, Pill, useFlash } from '../../components/patterns/kit'
import { useStore } from '../../app/bootstrap/scope'
import { agentTrace, agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { ApiError, failureText } from '../../services/agenttrace-api'
import { createLocalRepository, probeLocalBase } from '../../services/agenttrace-local'
import { actionLabel, daemonStateText, plainText } from '../plain'
import { DEMO_OPEN_HINT, DEMO_PICK_HINT, dirOpener } from '../open-dir'
import type {
  ConfigPatch,
  DaemonConfig,
  DirKey,
  McpConfig,
  McpTargetsStatus,
  Policy,
  PolicyMode,
  SkillStatus,
  SystemLogEntry,
} from '../../domain/agenttrace'

export type SettingsTab = 'appearance' | 'ai' | 'storage' | 'mcp'

const POLICY_MODES: {
  id: PolicyMode
  title: string
  plain: string
  example: string
  recommended?: boolean
  icon: ReactNode
}[] = [
  {
    id: 'deny',
    title: '严格守护',
    plain: 'AI 只查看信息和走标准流程，任何额外操作直接拦截。',
    example: '例子：AI 想在你的软件文件夹里自己跑一条命令 → 直接拒绝，并把这次拦截记进操作记录。',
    icon: <Lock size={18} aria-hidden="true" />,
  },
  {
    id: 'ask',
    title: '操作前先问我',
    plain: 'AI 需要执行额外操作时，先推送申请等你同意。',
    example: '例子：AI 想重建词库索引 → 先弹出申请卡，你点「仅同意本次」才会执行。',
    recommended: true,
    icon: <Hand size={18} aria-hidden="true" />,
  },
  {
    id: 'allow',
    title: '软件文件夹内自主处理',
    plain: '允许 AI 在软件自己的文件夹里处理允许范围内的操作，红线限制依然生效。',
    example: '例子：AI 可以直接整理软件文件夹里的文件；但提权、改系统或动文件夹外的路径仍会被拦。',
    icon: <Home size={18} aria-hidden="true" />,
  },
]

const GUARDS = ['只动软件自己的文件夹', '不提权、不改系统', '卸载必须你确认']

const DIR_HINTS = [
  '托管软件目录：你装进来的网页工具、小脚本都放在这里，换电脑时整个搬走就能继续用。',
  '快捷方式目录：桌面快捷方式生成的地方。',
  '数据根目录存放配置文件与操作账本，运行时固定只读；备份目录可自由改到其他空间充足的磁盘。',
]

type PickKey = 'appsDir' | 'desktopDir' | 'backupsDir'
type CheckState = 'idle' | 'checking' | 'connected' | 'disconnected'

function agoText(iso: string) {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function DirCard({
  title,
  desc,
  tone,
  icon,
  path,
  pickKey,
  readonlyReason,
  demo,
  busy,
  updated,
  error,
  moving,
  onOpen,
  onPick,
  onMove,
  onCancelMove,
}: {
  title: string
  desc: string
  tone: 'blue' | 'teal' | 'purple' | 'orange'
  icon: ReactNode
  path: string
  pickKey?: PickKey
  readonlyReason?: { title: string; points: string[] }
  demo: boolean
  busy: boolean
  updated: number
  error: unknown
  moving: { path: string; count: number } | null
  onOpen: () => void
  onPick?: () => void
  onMove: () => void
  onCancelMove: () => void
}) {
  const [toast, holder] = useToast()
  return (
    <article className="dirCard" data-tone={tone}>
      {holder}
      <div className="dirCardHead">
        <span className="dirIcon" aria-hidden="true">
          {icon}
        </span>
        <div className="dirHeadText">
          <div className="dirTitleRow">
            <strong>{title}</strong>
            {!pickKey &&
              (readonlyReason ? (
                <HoverCard
                  label={readonlyReason.title}
                  content={
                    <div className="atPopBody">
                      <strong>{readonlyReason.title}</strong>
                      <ul>
                        {readonlyReason.points.map((point) => (
                          <li key={point}>{point}</li>
                        ))}
                      </ul>
                    </div>
                  }
                >
                  <span className="dirReadonly">只读</span>
                </HoverCard>
              ) : (
                <span className="dirReadonly">只读</span>
              ))}
          </div>
          <p>{desc}</p>
        </div>
      </div>

      <HoverCard
        label={'查看' + title + '的完整路径'}
        content={
          <div className="atPopBody">
            <strong>完整路径</strong>
            <p className="atMono">{path || '暂未设置'}</p>
            {path && (
              <div className="atPopAction">
                <button
                  type="button"
                  className="atLink"
                  onClick={() =>
                    void copyText(path).then((ok) =>
                      toast(ok ? 'success' : 'error', ok ? '路径已复制' : '复制没有成功'),
                    )
                  }
                >
                  复制路径
                </button>
              </div>
            )}
          </div>
        }
      >
        <div className="dirPathBox">
          <span className="dirPathText">{path || '暂未设置'}</span>
        </div>
      </HoverCard>

      {error !== null && <RowError error={error} />}

      {moving && (
        <div className="dirConfirm" role="alertdialog" aria-label="确认是否一并迁移">
          <span>这个目录里已有 {moving.count} 个软件，要一起搬过去吗？</span>
          <div className="dirConfirmBtns">
            <Pill kind="soft" onClick={onMove}>
              一起搬过去
            </Pill>
            <Pill kind="ghost" onClick={onCancelMove}>
              先不换
            </Pill>
          </div>
        </div>
      )}

      <div className="dirCardFoot">
        <Flash token={updated}>已更新</Flash>
        <div className="dirCardBtns">
          <Pill kind="outline" icon={<FolderOpen size={13} />} inactive={demo} onClick={onOpen}>
            打开
          </Pill>
          {pickKey && (
            <Pill kind="soft" inactive={demo} loading={busy} onClick={onPick}>
              选择目录
            </Pill>
          )}
        </div>
      </div>
    </article>
  )
}

// 业务设置：AI 权限、文件与存储、连接 AI 助手，按设置页的二级导航只渲染当前分区。
export function BusinessSettings({ tab }: { tab: Exclude<SettingsTab, 'appearance'> }) {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [config, setConfig] = useState<DaemonConfig | null>(null)
  const [mcp, setMcp] = useState<McpConfig | null>(null)
  const [lastMcp, setLastMcp] = useState<SystemLogEntry | null>(null)
  const [skillStatus, setSkillStatus] = useState<SkillStatus | null>(null)
  const [mcpTargets, setMcpTargets] = useState<McpTargetsStatus | null>(null)
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([])
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([])
  const [installingMcp, setInstallingMcp] = useState(false)
  const [installingSkill, setInstallingSkill] = useState(false)
  const [launcher, setLauncher] = useState<{ file: string; exists: boolean } | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [busyDir, setBusyDir] = useState<DirKey | ''>('')
  const [dirErrors, setDirErrors] = useState<Partial<Record<DirKey, unknown>>>({})
  const [appCount, setAppCount] = useState(0)
  const [moving, setMoving] = useState<{ path: string; count: number } | null>(null)
  const [appsFlash, bumpApps] = useFlash()
  const [deskFlash, bumpDesk] = useFlash()
  const [backupsFlash, bumpBackups] = useFlash()
  const [copied, bumpCopied] = useFlash()
  const [launcherFlash, bumpLauncher] = useFlash()
  const [check, setCheck] = useState<CheckState>('idle')
  const [checkError, setCheckError] = useState<unknown>(null)
  const [toast, holder] = useToast()
  const writable = can('settings.write')
  const demo = trace.mode !== 'local'
  const openDir = dirOpener(repository, (kind, text) => toast(kind, text))

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      try {
        const [nextPolicy, nextConfig, nextMcp, rows, mcpPage] = await Promise.all([
          repository.policy(),
          repository.config(),
          repository.mcpConfig(),
          repository.listApps({}, signal),
          repository.systemLogs({ category: 'mcp', limit: 1 }, signal),
        ])
        if (signal?.aborted) return
        setPolicy(nextPolicy)
        setConfig(nextConfig)
        setMcp(nextMcp)
        setAppCount(rows.length)
        setLastMcp(mcpPage.entries[0] ?? null)
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取设置失败'))
      }
    },
    [repository],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    if (trace.mode === 'local') {
      repository?.launcherShortcut?.().then(setLauncher, () => setLauncher(null))
    } else {
      setLauncher(null)
    }
    if (repository?.skillStatus) {
      repository.skillStatus(controller.signal).then(
        (status) => {
          setSkillStatus(status)
          const detected = status.targets.filter((item) => item.detected).map((item) => item.id)
          setSelectedSkillIds(detected.length > 0 ? detected : ['agents'])
        },
        () => {
          setSkillStatus(null)
          setSelectedSkillIds([])
        },
      )
    } else {
      setSkillStatus(null)
      setSelectedSkillIds([])
    }
    if (repository?.mcpTargets) {
      repository.mcpTargets(controller.signal).then(
        (status) => {
          setMcpTargets(status)
          setSelectedMcpIds(status.targets.filter((item) => item.detected).map((item) => item.id))
        },
        () => {
          setMcpTargets(null)
          setSelectedMcpIds([])
        },
      )
    } else {
      setMcpTargets(null)
      setSelectedMcpIds([])
    }
    setCheck('idle')
    setCheckError(null)
    return () => controller.abort()
  }, [load, repository, trace.mode])

  async function savePolicy(mode: PolicyMode) {
    if (!repository || mode === policy?.mode) return
    setSavingPolicy(true)
    try {
      setPolicy(await repository.updatePolicy({ mode }))
      toast('success', '已更新 AI 权限设置')
    } catch (error) {
      toast('error', plainText(failureText(error)))
    } finally {
      setSavingPolicy(false)
    }
  }

  async function applyDir(patch: ConfigPatch, key: DirKey) {
    if (!repository) return null
    setBusyDir(key)
    setDirErrors((current) => ({ ...current, [key]: undefined }))
    try {
      const result = await repository.updateConfig(patch)
      setConfig(result.config)
      return result
    } catch (error) {
      setDirErrors((current) => ({ ...current, [key]: error }))
      return null
    } finally {
      setBusyDir('')
    }
  }

  // 选完目录立即生效，没有「保存」按钮；演示模式只给一句温和提示。
  async function pickDir(key: PickKey) {
    if (!repository?.pickDirectory) {
      toast('info', DEMO_PICK_HINT)
      return
    }
    setBusyDir(key)
    setDirErrors((current) => ({ ...current, [key]: undefined }))
    let path = ''
    try {
      const result = await repository.pickDirectory(key)
      if (!result.ok) return
      path = result.path
    } catch (error) {
      setDirErrors((current) => ({ ...current, [key]: error }))
      return
    } finally {
      setBusyDir('')
    }
    if (key === 'appsDir' && appCount > 0) {
      setMoving({ path, count: appCount })
      return
    }
    await applyDir({ [key]: path }, key)
    if (key === 'appsDir') bumpApps()
    else if (key === 'desktopDir') bumpDesk()
    else bumpBackups()
  }

  async function moveTogether() {
    if (!moving) return
    const result = await applyDir({ appsDir: moving.path, migrate: true }, 'appsDir')
    setMoving(null)
    if (result) {
      bumpApps()
      toast('success', `已更换目录，并搬过去 ${result.migrated.length} 个软件`)
    }
  }

  async function copyMcp() {
    if (!mcp) return
    const ok = await copyText(JSON.stringify(mcp.config, null, 2))
    if (ok) {
      bumpCopied()
    } else {
      toast('error', '复制没有成功，请展开配置原文手动复制')
    }
  }

  // 「检查连接」真实访问本机后台服务与最近 AI 调用记录，不伪造已连接。
  async function checkConnection() {
    setCheck('checking')
    setCheckError(null)
    try {
      const local = await probeLocalBase()
      if (!local) throw new Error('本机后台服务没有响应，请确认 AgentTrace 守护进程已启动')
      const localRepo = createLocalRepository(local.base)
      await localRepo.health()
      if (trace.mode !== 'local') await agentTrace.select('local')
      const mcpPage = await localRepo.systemLogs({ category: 'mcp', limit: 1 })
      setLastMcp(mcpPage.entries[0] ?? null)
      setCheck('connected')
    } catch (error) {
      setCheckError(error)
      setCheck('disconnected')
    }
  }

  async function createLauncher() {
    if (!repository?.createLauncherShortcut) {
      toast('info', '演示模式不能在你的桌面生成快捷方式，装到你自己电脑上就能用了')
      return
    }
    try {
      await repository.createLauncherShortcut()
      setLauncher((current) => (current ? { ...current, exists: true } : current))
      bumpLauncher()
    } catch (error) {
      toast('error', plainText(failureText(error)))
    }
  }

  function toggleTargetId(current: string[], id: string): string[] {
    return current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
  }

  async function handleInstallMcp() {
    if (!repository?.installMcp) {
      toast('info', '演示模式不能写入你的电脑配置，装到本机后点这里就能勾选写入 AI 助手')
      return
    }
    if (selectedMcpIds.length === 0) {
      toast('info', '请先勾选至少一个要接入的 AI 助手')
      return
    }
    setInstallingMcp(true)
    try {
      const result = await repository.installMcp(selectedMcpIds)
      setMcpTargets({ entry: result.entry, targets: result.targets })
      toast(
        'success',
        demo
          ? `演示沙盒已模拟写入 MCP 配置到：${result.installed.map((item) => item.label).join('、')}（未改动本机文件）`
          : `已写入 MCP 配置到：${result.installed.map((item) => item.label).join('、')}（已自动备份原配置），刷新或重开对应 AI 助手即可生效`,
      )
    } catch (error) {
      toast('error', plainText(failureText(error)))
    } finally {
      setInstallingMcp(false)
    }
  }

  async function handleInstallSkill() {
    if (!repository?.installSkill) {
      toast('info', '演示模式不能写入你的电脑目录，装到本机后点这里就能把装机技能一键安装到 AI 助手')
      return
    }
    if (selectedSkillIds.length === 0) {
      toast('info', '请先勾选至少一个要安装装机技能的 AI 助手')
      return
    }
    setInstallingSkill(true)
    try {
      const result = await repository.installSkill(selectedSkillIds)
      setSkillStatus({ sourceFile: result.sourceFile, targets: result.targets })
      toast(
        'success',
        (demo ? '演示沙盒已模拟安装装机技能到：' : '已安装装机技能到：') +
          result.installed.map((item) => item.label).join('、'),
      )
    } catch (error) {
      toast('error', plainText(failureText(error)))
    } finally {
      setInstallingSkill(false)
    }
  }

  const detectedTargets = skillStatus?.targets.filter((item) => item.detected) ?? []
  const installedTargets = skillStatus?.targets.filter((item) => item.installed) ?? []

  const serviceAlive = !demo || check === 'connected'
  // 演示/体验模式里的“最近一次 AI 调用”是沙盒数据，不能拿来宣称已检测到真实 AI 助手。
  const mcpSeen = trace.mode === 'local' ? lastMcp : null

  return (
    <div className="businessStack">
      {holder}
      {phase === 'failed' && <InlineError>{plainText(message)}</InlineError>}

      {tab === 'ai' && (
        <section className="card businessCard" aria-label="AI 权限">
          <div className="cardHeading">
            <div className="titleWithHint">
              <h2>
                <ShieldCheck size={18} />
                AI 权限
              </h2>
              <Hint
                title="什么是额外操作"
                points={[
                  '额外操作指在软件常规启停之外执行命令，或动到软件自己文件夹以外的位置。',
                  '这三档只约束外部 AI 助手，你自己点界面按钮不受影响。',
                ]}
              />
            </div>
            {policy && (
              <Status tone="info">
                {'当前：' + (POLICY_MODES.find((item) => item.id === policy.mode)?.title ?? policy.mode)}
              </Status>
            )}
          </div>

          <fieldset className="policyField">
            <legend>AI 需要执行额外操作时</legend>
            <div className="policyGrid">
              {POLICY_MODES.map((item) => {
                const selected = policy?.mode === item.id
                return (
                  <label key={item.id} className="policyOption">
                    <input
                      type="radio"
                      name="policy"
                      aria-label={item.title}
                      checked={selected}
                      disabled={!writable || savingPolicy || !policy}
                      onChange={() => void savePolicy(item.id)}
                    />
                    <div className="policyTop">
                      <span className="policyIcon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="policyCheck" aria-hidden="true">
                        {selected && <Check size={14} strokeWidth={2.5} />}
                      </span>
                    </div>
                    <strong className="policyTitle">
                      <span>{item.title}</span>
                      {item.recommended && <span className="policyRec">推荐</span>}
                    </strong>
                    <span className="policyDesc">{item.plain}</span>
                    <div className="policyExample">{item.example}</div>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div className="guardStrip">
            {GUARDS.map((tag) => (
              <span key={tag} className="guardBadge">
                <ShieldCheck size={14} aria-hidden="true" />
                {tag}
              </span>
            ))}
          </div>

          {policy && (
            <details className="ruleFold">
              <summary>查看具体拦截规则</summary>
              <ul>
                {policy.hardRedLines.map((rule) => (
                  <li key={rule.id}>{plainText(rule.title)}</li>
                ))}
              </ul>
              <p>审批超过 {Math.round(policy.approvalTimeoutMs / 1000)} 秒没有处理，会自动拒绝。</p>
            </details>
          )}
        </section>
      )}

      {tab === 'storage' && (
        <section className="card businessCard" aria-label="文件与存储">
          <div className="cardHeading">
            <div className="titleWithHint">
              <h2>
                <FolderCog size={18} />
                文件与存储
              </h2>
              <Hint title="这四个文件夹分别放什么" points={DIR_HINTS} />
            </div>
            {demo && <Status tone="neutral">体验模式 · 仅预览路径</Status>}
          </div>

          <div className="dirGrid">
            <DirCard
              title="托管软件目录"
              desc="安装进来的网页工具、脚本和便携软件都放在这里"
              tone="blue"
              icon={<FolderCog size={18} />}
              path={config?.appsDir ?? ''}
              pickKey="appsDir"
              demo={demo}
              busy={busyDir === 'appsDir'}
              updated={appsFlash}
              error={dirErrors.appsDir ?? null}
              moving={moving}
              onOpen={() => void openDir({ key: 'appsDir' })}
              onPick={() => void pickDir('appsDir')}
              onMove={() => void moveTogether()}
              onCancelMove={() => setMoving(null)}
            />
            <DirCard
              title="快捷方式目录"
              desc="桌面一键启动快捷方式生成的位置"
              tone="teal"
              icon={<Link2 size={18} />}
              path={config?.desktopDir ?? ''}
              pickKey="desktopDir"
              demo={demo}
              busy={busyDir === 'desktopDir'}
              updated={deskFlash}
              error={dirErrors.desktopDir ?? null}
              moving={null}
              onOpen={() => void openDir({ key: 'desktopDir' })}
              onPick={() => void pickDir('desktopDir')}
              onMove={() => {}}
              onCancelMove={() => {}}
            />
            <DirCard
              title="数据根目录"
              desc="软件清册、运行记录和配置文件的统一根目录"
              tone="purple"
              icon={<Database size={18} />}
              path={config?.root ?? ''}
              readonlyReason={{
                title: '为什么数据根目录只读',
                points: [
                  '所有配置文件、软件清册和操作记录都存在这里，后台服务运行时不能直接热切换位置。',
                  '这里本身只占极少空间；真正占空间的软件本体和卸载备份，可以在「托管软件目录」和「备份目录」里自由换盘。',
                ],
              }}
              demo={demo}
              busy={false}
              updated={0}
              error={null}
              moving={null}
              onOpen={() => void openDir({ key: 'root' })}
              onMove={() => {}}
              onCancelMove={() => {}}
            />
            <DirCard
              title="备份目录"
              desc="安全卸载软件时自动保留的个人数据与产出"
              tone="orange"
              icon={<Archive size={18} />}
              path={config?.backupsDir ?? ''}
              pickKey="backupsDir"
              demo={demo}
              busy={busyDir === 'backupsDir'}
              updated={backupsFlash}
              error={dirErrors.backupsDir ?? null}
              moving={null}
              onOpen={() => void openDir({ key: 'backupsDir' })}
              onPick={() => void pickDir('backupsDir')}
              onMove={() => {}}
              onCancelMove={() => {}}
            />
          </div>

          {config && (
            <p className="storageFootNote">
              <Clock size={14} aria-hidden="true" />
              <span>软件超过 {config.idleDays} 天没有使用，会在首页和体检中被标为「久未使用」。</span>
            </p>
          )}
        </section>
      )}

      {tab === 'mcp' && (
        <>
          <section className="card businessCard" aria-label="连接 AI 助手">
            <div className="cardHeading">
              <div className="mcpHeadingText">
                <h2>
                  <Terminal size={18} />
                  连接 AI 助手
                </h2>
                <p className="mcpLead">
                  分别勾选要接入的 AI 助手并写入 MCP 配置与装机技能，刷新或重启对应客户端后即可使用。
                </p>
              </div>
            </div>

            <div className="mcpStatusStrip" aria-label="连接状态">
              <div className="mcpStatusItems">
                <span
                  className="mcpStatusItem"
                  data-tone={serviceAlive ? 'ok' : check === 'disconnected' ? 'warn' : 'neutral'}
                >
                  {serviceAlive ? (
                    <CheckCircle2 size={14} aria-hidden="true" />
                  ) : (
                    <Terminal size={14} aria-hidden="true" />
                  )}
                  <span>
                    {serviceAlive
                      ? `本机服务正常运行（${daemonStateText(trace.health)}）`
                      : check === 'disconnected'
                        ? '未连上本机服务'
                        : '当前为体验模式'}
                  </span>
                </span>
                <span className="mcpStatusItem" data-tone={mcpSeen ? 'ok' : 'neutral'}>
                  <Bot size={14} aria-hidden="true" />
                  <span>
                    {mcpSeen
                      ? `已检测到 AI 助手 · 最近活跃：${agoText(mcpSeen.at)}（${actionLabel(mcpSeen.action)}）`
                      : demo
                        ? '体验模式 · 已加载 6 个主流 AI 助手示例（沙盒模拟）'
                        : '暂未检测到 AI 助手调用'}
                  </span>
                </span>
              </div>
              <Pill
                kind="outline"
                icon={<RefreshCw size={14} />}
                loading={check === 'checking'}
                onClick={() => void checkConnection()}
              >
                检查连接
              </Pill>
            </div>

            {checkError !== null && (
              <ErrorDetail
                text="没有连上本机后台服务，请确认 AgentTrace 已经启动"
                code={(checkError as ApiError).code}
              />
            )}

            <div className="targetPickerPanel">
              <div className="targetPickerHead">
                <div className="targetPickerTitle">
                  <strong>1. 写入 MCP 配置</strong>
                  <span className="targetPickerSub">
                    勾选要接入的 AI 助手（写入前自动备份原配置），刷新或重启对应客户端即可生效
                  </span>
                </div>
                {mcpTargets && (
                  <div className="targetPickerActions">
                    <button
                      type="button"
                      className="targetQuickBtn"
                      onClick={() => setSelectedMcpIds(mcpTargets.targets.map((item) => item.id))}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="targetQuickBtn"
                      onClick={() =>
                        setSelectedMcpIds(mcpTargets.targets.filter((item) => item.detected).map((item) => item.id))
                      }
                    >
                      仅选已检测
                    </button>
                    <button type="button" className="targetQuickBtn" onClick={() => setSelectedMcpIds([])}>
                      清空
                    </button>
                  </div>
                )}
              </div>

              {mcpTargets && (
                <div className="targetGrid">
                  {mcpTargets.targets.map((item) => {
                    const checked = selectedMcpIds.includes(item.id)
                    return (
                      <label key={item.id} className="targetCheckCard" data-checked={checked || undefined}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setSelectedMcpIds((cur) => toggleTargetId(cur, item.id))}
                        />
                        <span className="targetLabel">{item.label}</span>
                        <span className="targetBadges">
                          {item.detected && <span className="targetBadge">已检测到</span>}
                          {item.upToDate ? (
                            <span className="targetBadge" data-tone="ok">
                              已最新
                            </span>
                          ) : item.installed ? (
                            <span className="targetBadge" data-tone="warn">
                              需更新
                            </span>
                          ) : null}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}

              <div className="targetPanelFoot">
                <Pill
                  kind="solid"
                  icon={<Bot size={14} />}
                  loading={installingMcp}
                  onClick={() => void handleInstallMcp()}
                >
                  一键写入 MCP 配置（已选 {selectedMcpIds.length} 个）
                </Pill>
                <Pill kind="outline" icon={<Copy size={14} />} disabled={!mcp} onClick={() => void copyMcp()}>
                  复制配置 JSON
                </Pill>
                <Flash token={copied}>已复制</Flash>
              </div>

              <details className="ruleFold mcpFold">
                <summary>查看接入配置原文（JSON）</summary>
                <pre className="mcpJson">{mcp ? JSON.stringify(mcp.config, null, 2) : '正在读取接入配置…'}</pre>
              </details>
            </div>

            <div className="targetPickerPanel">
              <div className="targetPickerHead">
                <div className="targetPickerTitle">
                  <strong>2. 安装装机技能（Skill）</strong>
                  <span className="targetPickerSub">让 AI 助手按标准流程完成只读侦察、安全初筛与图形化装机确认</span>
                </div>
                {skillStatus && (
                  <div className="targetPickerActions">
                    <button
                      type="button"
                      className="targetQuickBtn"
                      onClick={() => setSelectedSkillIds(skillStatus.targets.map((item) => item.id))}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="targetQuickBtn"
                      onClick={() => {
                        const detected = detectedTargets.map((item) => item.id)
                        setSelectedSkillIds(detected.length > 0 ? detected : ['agents'])
                      }}
                    >
                      仅选已检测
                    </button>
                    <button type="button" className="targetQuickBtn" onClick={() => setSelectedSkillIds([])}>
                      清空
                    </button>
                  </div>
                )}
              </div>

              {skillStatus && (
                <div className="targetGrid">
                  {skillStatus.targets.map((item) => {
                    const checked = selectedSkillIds.includes(item.id)
                    return (
                      <label key={item.id} className="targetCheckCard" data-checked={checked || undefined}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setSelectedSkillIds((cur) => toggleTargetId(cur, item.id))}
                        />
                        <span className="targetLabel">{item.label}</span>
                        <span className="targetBadges">
                          {item.detected && <span className="targetBadge">已检测到</span>}
                          {item.upToDate ? (
                            <span className="targetBadge" data-tone="ok">
                              已最新
                            </span>
                          ) : item.installed ? (
                            <span className="targetBadge" data-tone="warn">
                              需更新
                            </span>
                          ) : null}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}

              <div className="targetPanelFoot">
                <Pill
                  kind="solid"
                  icon={<Sparkles size={14} />}
                  loading={installingSkill}
                  onClick={() => void handleInstallSkill()}
                >
                  安装装机技能（已选 {selectedSkillIds.length} 个）
                </Pill>
                <Pill
                  kind="outline"
                  icon={<FolderOpen size={14} />}
                  inactive={demo}
                  onClick={() => {
                    if (demo) toast('info', DEMO_OPEN_HINT)
                    else void openDir({ key: 'skill' })
                  }}
                >
                  打开技能目录
                </Pill>
                {!demo && installedTargets.length > 0 && (
                  <span className="targetInstalledNote" role="status">
                    当前已安装：{installedTargets.map((item) => item.label).join('、')}
                  </span>
                )}
              </div>
            </div>
          </section>

          <section className="card businessCard launcherCard" aria-label="桌面启动快捷方式">
            <div className="launcherInfo">
              <span className="launcherIcon" aria-hidden="true">
                <Monitor size={18} />
              </span>
              <div className="launcherText">
                <strong>桌面启动快捷方式</strong>
                <span>双击就能启动 AgentTrace，后台就绪后会自动用浏览器打开界面</span>
              </div>
            </div>
            <div className="launcherActions">
              <Flash token={launcherFlash} ms={1800}>
                桌面已生成
              </Flash>
              <Pill
                kind="outline"
                icon={<FolderOpen size={13} />}
                inactive={demo}
                onClick={() => {
                  if (demo) toast('info', DEMO_OPEN_HINT)
                  else void openDir({ key: 'desktopDir' })
                }}
              >
                打开所在文件夹
              </Pill>
              <Pill kind="soft" inactive={demo} onClick={() => void createLauncher()}>
                {launcher?.exists ? '重新生成' : '生成到桌面'}
              </Pill>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
