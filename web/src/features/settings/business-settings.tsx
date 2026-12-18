import { useCallback, useEffect, useState } from 'react'
import { Copy, FileCode2, FolderCog, FolderOpen, ShieldCheck, Terminal } from 'lucide-react'
import { Status } from '../../components/primitives/ui'
import { ErrorDetail, Hint, HoverCard, RowError } from '../../components/overlays/hint'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Flash, Pill, PillStatus, useFlash } from '../../components/patterns/kit'
import { useStore } from '../../app/bootstrap/scope'
import { agentTrace, agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { ApiError, failureText } from '../../services/agenttrace-api'
import { createLocalRepository } from '../../services/agenttrace-local'
import { daemonStateText, plainText } from '../plain'
import { DEMO_OPEN_HINT, DEMO_PICK_HINT, dirOpener } from '../open-dir'
import type { ConfigPatch, DaemonConfig, DirKey, McpConfig, Policy, PolicyMode } from '../../domain/agenttrace'

export type SettingsTab = 'appearance' | 'ai' | 'storage' | 'mcp'

const POLICY_MODES: { id: PolicyMode; title: string; plain: string; recommended?: boolean }[] = [
  { id: 'deny', title: '拒绝', plain: '一律拦截，只保留标准流程' },
  { id: 'ask', title: '每次询问', plain: '先推给你审批，同意才执行', recommended: true },
  { id: 'allow', title: '范围内自主', plain: '在软件自己的文件夹里可直接执行，红线照常生效' },
]
const GUARDS = ['只动软件自己的文件夹', '不提权、不改系统', '卸载必审批']
const DIR_HINTS = [
  '托管软件目录：你装进来的网页工具、小脚本都放在这里，换电脑时整个搬走就能继续用。',
  '快捷方式目录：桌面快捷方式生成的地方。',
  '数据根目录与备份目录只读，不能更换。',
]
const MCP_STEPS = ['打开 TRAE，进「设置 → MCP」', '把下面这段配置粘进去并保存', '回到这里，点「检查连接」']

type PickKey = 'appsDir' | 'desktopDir'
type CheckState = 'idle' | 'checking' | 'connected' | 'disconnected'

function DirRow({
  title,
  path,
  pickKey,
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
  path: string
  pickKey?: PickKey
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
    <div className="atRow dirRow">
      {holder}
      <div className="atRowText">
        <span className="atRowTitle isCompact">{title}</span>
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
                    复制
                  </button>
                </div>
              )}
            </div>
          }
        >
          <span className="atRowPath">{path || '暂未设置'}</span>
        </HoverCard>
        {error !== null && <RowError error={error} />}
        {moving && (
          <span className="dirConfirm" role="alertdialog" aria-label="确认是否一并迁移">
            <span>这个目录里已有 {moving.count} 个软件，要一起搬过去吗？</span>
            <Pill kind="soft" onClick={onMove}>
              一起搬过去
            </Pill>
            <Pill kind="ghost" onClick={onCancelMove}>
              先不换
            </Pill>
          </span>
        )}
      </div>
      <div className="atRowActions">
        <Flash token={updated}>已更新</Flash>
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
  )
}

// 业务设置：AI 越界权限、目录与存储、接入外部 AI 的配置，按设置页的二级导航只渲染当前分区。
export function BusinessSettings({ tab }: { tab: Exclude<SettingsTab, 'appearance'> }) {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [config, setConfig] = useState<DaemonConfig | null>(null)
  const [mcp, setMcp] = useState<McpConfig | null>(null)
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
  const [copied, bumpCopied] = useFlash()
  const [launcherFlash, bumpLauncher] = useFlash()
  const [showConfig, setShowConfig] = useState(false)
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
        const [nextPolicy, nextConfig, nextMcp, rows] = await Promise.all([
          repository.policy(),
          repository.config(),
          repository.mcpConfig(),
          repository.listApps({}, signal),
        ])
        if (signal?.aborted) return
        setPolicy(nextPolicy)
        setConfig(nextConfig)
        setMcp(nextMcp)
        setAppCount(rows.length)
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
    setCheck('idle')
    setCheckError(null)
    return () => controller.abort()
  }, [load, repository, trace.mode])

  async function savePolicy(mode: PolicyMode) {
    if (!repository || mode === policy?.mode) return
    setSavingPolicy(true)
    try {
      setPolicy(await repository.updatePolicy({ mode }))
      toast('success', '已更新 AI 越界执行权限')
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
    else bumpDesk()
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
    if (ok) bumpCopied()
    else toast('error', '复制没有成功，请展开配置手动选中复制')
  }

  // 「检查连接」真实访问后台服务的运行情况接口，不伪造已连接。
  async function checkConnection() {
    setCheck('checking')
    setCheckError(null)
    try {
      await createLocalRepository().health()
      if (trace.mode !== 'local') await agentTrace.select('local')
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

  const checkPill =
    check === 'checking' ? (
      <PillStatus tone="accent">检查中…</PillStatus>
    ) : check === 'connected' ? (
      <PillStatus tone="success">已连接</PillStatus>
    ) : check === 'disconnected' ? (
      <PillStatus tone="neutral">未连接</PillStatus>
    ) : (
      <PillStatus tone={demo ? 'warning' : 'neutral'}>{demo ? '演示模式' : '未检查'}</PillStatus>
    )

  return (
    <>
      {holder}
      {phase === 'failed' && <InlineError>{plainText(message)}</InlineError>}
      {tab === 'ai' && (
        <section className="card businessCard" aria-label="AI 越界执行权限">
          <div className="cardHeading">
            <h2>
              <ShieldCheck size={18} />
              AI 越界执行权限
            </h2>
            {policy && (
              <Status tone="info">
                {'当前：' + (POLICY_MODES.find((item) => item.id === policy.mode)?.title ?? policy.mode)}
              </Status>
            )}
          </div>
          <fieldset className="policyField">
            <legend className="legendWithHint">
              AI 申请越界执行时
              <Hint
                title="越界执行是什么"
                points={['越界指动到软件自己文件夹之外的地方。', '三种模式只影响 AI，你自己点按钮不受限制。']}
              />
            </legend>
            <div className="policyChoices">
              {POLICY_MODES.map((item) => (
                <label key={item.id}>
                  <input
                    type="radio"
                    name="policy"
                    aria-label={item.title}
                    checked={policy?.mode === item.id}
                    disabled={!writable || savingPolicy || !policy}
                    onChange={() => void savePolicy(item.id)}
                  />
                  <strong>
                    {item.title}
                    {item.recommended && <Status tone="info">推荐</Status>}
                  </strong>
                  <span>{item.plain}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <ul className="guardTags">
            {GUARDS.map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
          {policy && (
            <details className="ruleFold">
              <summary>查看拦截规则</summary>
              <ul>
                {policy.hardRedLines.map((rule) => (
                  <li key={rule.id}>{plainText(rule.title)}</li>
                ))}
              </ul>
              <p>审批超过 {Math.round(policy.approvalTimeoutMs / 1000)} 秒没有处理，会自动拒绝</p>
            </details>
          )}
        </section>
      )}

      {tab === 'storage' && (
        <section className="card businessCard" aria-label="目录与存储">
          <div className="cardHeading">
            <h2>
              <FolderCog size={18} />
              目录与存储
            </h2>
            <Hint title="这几个目录分别放什么" points={DIR_HINTS} />
          </div>
          <div className="dirList">
            <DirRow
              title="托管软件目录"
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
            <DirRow
              title="快捷方式目录"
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
            <DirRow
              title="数据根目录"
              path={config?.root ?? ''}
              demo={demo}
              busy={false}
              updated={0}
              error={null}
              moving={null}
              onOpen={() => void openDir({ key: 'root' })}
              onMove={() => {}}
              onCancelMove={() => {}}
            />
            <DirRow
              title="备份目录"
              path={config?.backupsDir ?? ''}
              demo={demo}
              busy={false}
              updated={0}
              error={null}
              moving={null}
              onOpen={() => void openDir({ key: 'backupsDir' })}
              onMove={() => {}}
              onCancelMove={() => {}}
            />
          </div>
          {config && <p className="ruleList">软件超过 {config.idleDays} 天没有使用，会被标为「久未使用」。</p>}
        </section>
      )}

      {tab === 'mcp' && (
        <section className="card businessCard" aria-label="MCP 接入">
          <div className="cardHeading">
            <div className="titleWithHint">
              <h2>
                <Terminal size={18} />把 AgentTrace 接到 TRAE 里，AI 就能帮你管这些软件
              </h2>
              <Hint
                title="怎么配置（3 步）"
                points={MCP_STEPS}
                action={(close) => (
                  <button
                    type="button"
                    className="atLink"
                    onClick={() => {
                      close()
                      if (demo) toast('info', DEMO_OPEN_HINT)
                      else void openDir({ key: 'skill' })
                    }}
                  >
                    一键打开技能安装位置
                  </button>
                )}
              />
            </div>
            <div className="mcpStatus">
              {checkPill}
              {checkError !== null && (
                <ErrorDetail
                  text="没有连上本机后台服务，请确认 AgentTrace 已经启动"
                  code={(checkError as ApiError).code}
                />
              )}
              <Pill kind="outline" loading={check === 'checking'} onClick={() => void checkConnection()}>
                检查连接
              </Pill>
            </div>
          </div>
          <p className="ruleList" role="status">
            {demo
              ? '当前为演示模式。点「检查连接」会真的去连你电脑上的 AgentTrace 后台服务'
              : '复制下面的接入配置，粘到 TRAE 的设置里就好 · ' + daemonStateText(trace.health)}
          </p>
          <div className="atRow">
            <div className="atRowText">
              <span className="atRowTitle isCompact">
                <FileCode2 size={14} />
                接入配置
              </span>
            </div>
            <div className="atRowActions">
              <Flash token={copied}>已复制</Flash>
              <Pill kind="outline" onClick={() => setShowConfig((current) => !current)}>
                {showConfig ? '收起配置' : '查看配置'}
              </Pill>
              <Pill kind="soft" icon={<Copy size={13} />} disabled={!mcp} onClick={() => void copyMcp()}>
                复制
              </Pill>
            </div>
          </div>
          {showConfig && (
            <pre className="mcpJson">{mcp ? JSON.stringify(mcp.config, null, 2) : '正在读取接入配置…'}</pre>
          )}
          <div className="atRow">
            <div className="atRowText">
              <span className="atRowTitle isCompact">桌面快捷方式</span>
              <span className="atRowNote">双击就能打开，启动好会用浏览器自动打开首页</span>
            </div>
            <div className="atRowActions">
              <Flash token={launcherFlash} ms={1800}>
                桌面已生成
              </Flash>
              <Pill
                kind="outline"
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
          </div>
        </section>
      )}
    </>
  )
}
