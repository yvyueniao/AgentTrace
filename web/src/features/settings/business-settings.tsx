import { useCallback, useEffect, useState } from 'react'
import { Copy, FolderCog, ShieldCheck, Terminal } from 'lucide-react'
import { Button, Input, Modal, Status } from '../../components/primitives/ui'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { ApiError, failureText } from '../../services/agenttrace-api'
import type { DaemonConfig, McpConfig, Policy, PolicyMode } from '../../domain/agenttrace'

const POLICY_MODES: { id: PolicyMode; title: string; plain: string; recommended?: boolean }[] = [
  { id: 'deny', title: '拒绝', plain: 'AI 申请越界执行时一律拦截，只保留标准流程。' },
  { id: 'ask', title: '每次询问', plain: 'AI 申请越界执行时先推给你审批，你点「同意」才会执行。', recommended: true },
  { id: 'allow', title: '允许在笼子内自主处理', plain: 'AI 可以在笼子内直接执行，但仍然受下面三条硬红线约束。' },
]

// 业务设置：越界权限策略、托管目录、接入外部 AI 的 MCP 配置。外观与皮肤仍由原有设置页负责。
export function BusinessSettings() {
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

  const load = useCallback(async () => {
    if (!repository) return
    try {
      const [nextPolicy, nextConfig, nextMcp] = await Promise.all([
        repository.policy(),
        repository.config(),
        repository.mcpConfig(),
      ])
      setPolicy(nextPolicy)
      setConfig(nextConfig)
      setMcp(nextMcp)
      setDraftDir(nextConfig.appsDir)
      setPhase('ready')
      setMessage('')
    } catch (error) {
      setPhase('failed')
      setMessage(failureText(error, '读取业务设置失败'))
    }
  }, [repository])
  useEffect(() => {
    void load()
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
      toast('success', result.migrated.length ? `已把 ${result.migrated.length} 个应用迁移到新目录` : '已更新托管目录')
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
    toast(copied ? 'success' : 'error', copied ? '已复制 MCP 配置，粘进 TRAE 即可' : '浏览器拒绝了复制，请手动选中复制')
  }

  const daemonState =
    trace.mode === 'local' && trace.health
      ? `守护进程已连通：pid ${trace.health.pid} · Node ${trace.health.node} · 已运行 ${Math.max(1, Math.round(trace.health.uptimeSec / 60))} 分钟`
      : trace.mode === 'demo'
        ? '当前是公网演示模式：没有连接本机守护进程，下面的配置只是示例。'
        : '正在检测本机守护进程…'

  return (
    <>
      {holder}
      {phase === 'failed' && <InlineError>{message}</InlineError>}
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
          <legend>AI 申请越界执行（标准流程之外的动作）时怎么办？</legend>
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
        <div className="redLines">
          <h3>后端死守的三条硬红线（任何模式下都生效）</h3>
          <ol>
            <li>自定义命令的工作目录强制锁死在目标笼子内（&lt;appsDir&gt;/&lt;app-id&gt;/）。</li>
            <li>禁止提权、禁止删改笼子外的系统路径、禁止改注册表或下载后直接执行。</li>
            <li>禁止读取 ~/.ssh 等敏感凭据目录，所有输出自动脱敏。</li>
          </ol>
          <p>另外：AI 通过 MCP 申请卸载时，无论策略如何都必须走人工审批，绝不会静默删掉你的软件。</p>
          {policy && policy.hardRedLines.length > 0 && (
            <p className="ruleList">后端实际拦截规则：{policy.hardRedLines.map((rule) => rule.title).join('、')}</p>
          )}
          {policy && (
            <p className="ruleList">
              审批超时 {Math.round(policy.approvalTimeoutMs / 1000)} 秒后自动拒绝 · 策略文件：{policy.file}
            </p>
          )}
        </div>
      </section>

      <section className="card businessCard" aria-label="托管目录设置">
        <div className="cardHeading">
          <h2>
            <FolderCog size={18} />
            托管目录设置
          </h2>
        </div>
        <label className="dirField" htmlFor="appsDir">
          托管目录（appsDir）
        </label>
        <div className="dirRow">
          <Input
            id="appsDir"
            value={draftDir}
            disabled={!writable || !config}
            onChange={(event) => setDraftDir(event.target.value)}
          />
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
          <div className="configFacts">
            <div>
              <span>数据根目录</span>
              <strong>{config.root}</strong>
            </div>
            <div>
              <span>备份目录</span>
              <strong>{config.backupsDir}</strong>
            </div>
            <div>
              <span>桌面快捷方式目录</span>
              <strong>{config.desktopDir}</strong>
            </div>
            <div>
              <span>久未使用阈值</span>
              <strong>{config.idleDays} 天</strong>
            </div>
          </div>
        )}
        <p className="ruleList">
          改目录时如果里面已经有应用，需要先停止全部应用，再选择「连同应用一起迁移」，否则应用会留在原地。
        </p>
      </section>

      <section className="card businessCard" aria-label="接入外部 AI（MCP 配置）">
        <div className="cardHeading">
          <h2>
            <Terminal size={18} />
            接入外部 AI（MCP 配置）
          </h2>
        </div>
        <p>把下面这段 JSON 粘进 TRAE / Codex / Claude 的 MCP 配置，即可使用 AgentTrace 的标准工具。</p>
        <pre className="mcpJson">{mcp ? JSON.stringify(mcp.config, null, 2) : '正在读取 MCP 配置…'}</pre>
        <div className="mcpActions">
          <Button type="primary" icon={<Copy size={16} />} disabled={!mcp} onClick={() => void copyMcp()}>
            一键复制
          </Button>
          <span className="daemonState" role="status">
            {daemonState}
          </span>
        </div>
        {mcp && <p className="ruleList">{mcp.note}</p>}
      </section>

      <Modal
        open={!!migrate}
        centered
        interaction="confirm"
        title="目录内已有应用"
        okText="连同应用一起迁移"
        cancelText="取消"
        okButtonProps={{ loading: savingDir }}
        onOk={() => void saveDir(true)}
        onCancel={() => setMigrate(null)}
      >
        <div className="migrateBody" data-astra-page="/settings">
          <p>
            当前托管目录内已有 {migrate?.length ?? 0} 个应用：{migrate?.join('、')}。
          </p>
          <p>只改目录会把这几个应用留在原地；选择迁移会把它们整体搬到新目录（需要先停止全部应用）。</p>
        </div>
      </Modal>
    </>
  )
}
