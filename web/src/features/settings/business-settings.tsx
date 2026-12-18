import { useCallback, useEffect, useState } from 'react'
import { Copy, ExternalLink, FolderCog, FolderOpen, ShieldCheck, Terminal } from 'lucide-react'
import { Button, Input, Modal, Status } from '../../components/primitives/ui'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { ApiError, failureText } from '../../services/agenttrace-api'
import type { DaemonConfig, McpConfig, Policy, PolicyMode } from '../../domain/agenttrace'

export type SettingsTab = 'appearance' | 'ai' | 'storage' | 'mcp'

const POLICY_MODES: { id: PolicyMode; title: string; plain: string; recommended?: boolean }[] = [
  { id: 'deny', title: '拒绝', plain: '一律拦截，只保留标准流程' },
  { id: 'ask', title: '每次询问', plain: '先推给你审批，同意才执行', recommended: true },
  { id: 'allow', title: '笼内自主', plain: '笼子内可直接执行，红线照常生效' },
]
const GUARDS = ['笼内锁定', '禁提权与系统修改', '卸载必审批']

// 业务设置：越界权限策略、托管目录、接入外部 AI 的 MCP 配置，按设置页的二级导航只渲染当前分区。
export function BusinessSettings({ tab }: { tab: Exclude<SettingsTab, 'appearance'> }) {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [config, setConfig] = useState<DaemonConfig | null>(null)
  const [mcp, setMcp] = useState<McpConfig | null>(null)
  const [draftDir, setDraftDir] = useState('')
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [savingDir, setSavingDir] = useState(false)
  const [migrate, setMigrate] = useState<string[] | null>(null)
  const [toast, holder] = useToast()
  const writable = can('settings.write')

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      try {
        const [nextPolicy, nextConfig, nextMcp] = await Promise.all([
          repository.policy(),
          repository.config(),
          repository.mcpConfig(),
        ])
        if (signal?.aborted) return
        setPolicy(nextPolicy)
        setConfig(nextConfig)
        setMcp(nextMcp)
        setDraftDir(nextConfig.appsDir)
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取业务设置失败'))
      }
    },
    [repository],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function savePolicy(mode: PolicyMode) {
    if (!repository || mode === policy?.mode) return
    setSavingPolicy(true)
    try {
      setPolicy(await repository.updatePolicy({ mode }))
      toast('success', '已更新 AI 越界执行权限')
    } catch (error) {
      toast('error', failureText(error))
    } finally {
      setSavingPolicy(false)
    }
  }
  async function saveDir(withMigrate: boolean) {
    if (!repository || !config) return
    setSavingDir(true)
    try {
      const result = await repository.updateConfig({ appsDir: draftDir.trim(), migrate: withMigrate })
      setConfig(result.config)
      setDraftDir(result.config.appsDir)
      setMigrate(null)
      toast('success', result.migrated.length ? `已迁移 ${result.migrated.length} 个应用` : '已更新托管目录')
    } catch (error) {
      if (error instanceof ApiError && error.code === 'APPS_DIR_NOT_EMPTY') {
        setMigrate((error.details as { apps?: string[] } | undefined)?.apps ?? [])
      } else {
        toast('error', failureText(error))
      }
    } finally {
      setSavingDir(false)
    }
  }
  async function copyMcp() {
    if (!mcp) return
    const copied = await copyText(JSON.stringify(mcp.config, null, 2))
    toast(copied ? 'success' : 'error', copied ? '已复制 MCP 配置' : '复制失败，请手动选中复制')
  }

  // 系统文件夹弹窗与资源管理器只有本机守护进程能提供；演示模式只给一句提示，不造假。
  const nativeHint = '演示模式：连接本机守护进程后可使用系统文件夹弹窗与资源管理器'
  async function pickDir(target: 'appsDir' | 'desktopDir') {
    if (trace.mode !== 'local' || !repository?.pickDirectory) {
      toast('info', nativeHint)
      return
    }
    try {
      const result = await repository.pickDirectory({
        initialDir: target === 'appsDir' ? draftDir : config?.desktopDir,
        title: target === 'appsDir' ? '选择托管软件目录' : '选择快捷方式目录',
      })
      if (result.cancelled || !result.path) return
      if (target === 'appsDir') {
        setDraftDir(result.path)
        return
      }
      setSavingDir(true)
      const updated = await repository.updateConfig({ desktopDir: result.path })
      setConfig(updated.config)
      toast('success', '已更新快捷方式目录')
    } catch (error) {
      toast('error', failureText(error))
    } finally {
      setSavingDir(false)
    }
  }
  async function openDir(target: string) {
    if (target === '') return
    if (trace.mode !== 'local' || !repository?.openDirectory) {
      toast('info', nativeHint)
      return
    }
    try {
      await repository.openDirectory(target)
    } catch (error) {
      toast('error', failureText(error))
    }
  }

  const daemonState =
    trace.mode === 'local' && trace.health
      ? `本机守护进程 pid ${trace.health.pid} · Node ${trace.health.node} · 已运行 ${Math.max(1, Math.round(trace.health.uptimeSec / 60))} 分钟`
      : trace.mode === 'demo'
        ? '未连接本机守护进程，配置仅作示例'
        : '正在检测本机守护进程…'

  return (
    <>
      {holder}
      {phase === 'failed' && <InlineError>{message}</InlineError>}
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
            <legend>AI 申请越界执行时</legend>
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
                  <li key={rule.id}>{rule.title}</li>
                ))}
              </ul>
              <p>审批超时 {Math.round(policy.approvalTimeoutMs / 1000)} 秒后自动拒绝</p>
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
          </div>
          <label className="dirField" htmlFor="appsDir">
            托管软件目录
          </label>
          <div className="dirRow">
            <Input
              id="appsDir"
              value={draftDir}
              disabled={!writable || !config}
              onChange={(event) => setDraftDir(event.target.value)}
            />
            <Button
              icon={<FolderOpen size={16} />}
              disabled={!writable || !config}
              onClick={() => void pickDir('appsDir')}
            >
              选择目录…
            </Button>
            <Button
              icon={<ExternalLink size={16} />}
              disabled={!config}
              onClick={() => void openDir(config?.appsDir ?? '')}
            >
              打开
            </Button>
            <Button
              type="primary"
              loading={savingDir}
              disabled={!writable || !config || draftDir.trim() === '' || draftDir.trim() === config.appsDir}
              onClick={() => void saveDir(false)}
            >
              保存
            </Button>
          </div>
          {config && (
            <ul className="dirList">
              <li>
                <span>快捷方式目录</span>
                <strong>{config.desktopDir}</strong>
                <Button
                  size="small"
                  icon={<FolderOpen size={14} />}
                  disabled={!writable}
                  onClick={() => void pickDir('desktopDir')}
                >
                  选择目录…
                </Button>
              </li>
              <li>
                <span>数据根目录</span>
                <strong>{config.root}</strong>
                <Button size="small" icon={<ExternalLink size={14} />} onClick={() => void openDir(config.root)}>
                  打开目录
                </Button>
              </li>
              <li>
                <span>备份目录</span>
                <strong>{config.backupsDir}</strong>
                <Button size="small" icon={<ExternalLink size={14} />} onClick={() => void openDir(config.backupsDir)}>
                  打开目录
                </Button>
              </li>
              <li>
                <span>久未使用阈值</span>
                <strong>{config.idleDays} 天</strong>
              </li>
            </ul>
          )}
          <p className="ruleList">目录内已有应用时，保存后可选择一并迁移</p>
        </section>
      )}

      {tab === 'mcp' && (
        <section className="card businessCard" aria-label="MCP 接入">
          <div className="cardHeading">
            <h2>
              <Terminal size={18} />
              MCP 接入
            </h2>
            <Status tone={trace.mode === 'local' ? 'success' : 'warning'}>
              {trace.mode === 'local' ? '已连通' : trace.mode === 'demo' ? '演示模式' : '检测中'}
            </Status>
          </div>
          <p className="ruleList" role="status">
            {daemonState}
          </p>
          <pre className="mcpJson">{mcp ? JSON.stringify(mcp.config, null, 2) : '正在读取 MCP 配置…'}</pre>
          <div className="mcpActions">
            <Button type="primary" icon={<Copy size={16} />} disabled={!mcp} onClick={() => void copyMcp()}>
              一键复制
            </Button>
          </div>
        </section>
      )}

      <Modal
        open={!!migrate}
        centered
        interaction="confirm"
        title="目录内已有应用"
        okText="一并迁移"
        cancelText="取消"
        okButtonProps={{ loading: savingDir }}
        onOk={() => void saveDir(true)}
        onCancel={() => setMigrate(null)}
      >
        <div className="migrateBody" data-astra-page="/settings">
          <p>
            已有 {migrate?.length ?? 0} 个应用：{migrate?.join('、')}
          </p>
          <p>只改目录会留在原地；迁移需先停止全部应用</p>
        </div>
      </Modal>
    </>
  )
}
