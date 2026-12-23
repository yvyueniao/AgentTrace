import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, HelpCircle } from 'lucide-react'
import { Input, InputNumber, Modal, Switch, stepLabels } from '../../components/primitives/ui'
import { Hint, HoverCard } from '../../components/overlays/hint'
import { useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillSelect, PillStatus } from '../../components/patterns/kit'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { plainText, runResultText } from '../plain'
import { DEMO_PICK_HINT } from '../open-dir'
import type {
  AgentTraceRepository,
  AppParam,
  AppParamsPayload,
  AppType,
  LaunchPreview,
  ParamValue,
} from '../../domain/agenttrace'

type Draft = Record<string, ParamValue | null>

// 空列表用同一个引用，避免每次渲染都生成新数组触发 effect。
const NO_PARAMS: AppParam[] = []

const SETUP_HINTS = [
  '这些参数来自安装时写下的说明书。改完保存即可，不用去翻配置文件。',
  '密钥：密钥不会写进说明书，也不会出现在界面上。',
  '保存时由本机守护进程直接写进这个软件自己文件夹里的 .env 文件。',
  'AgentTrace 只记「有没有配置过」，不记内容。',
]

function numberError(param: AppParam, value: ParamValue | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return `请输入 ${param.min}～${param.max} 之间的数字`
  if (value < (param.min ?? 0) || value > (param.max ?? Number.MAX_SAFE_INTEGER)) {
    return `请输入 ${param.min}～${param.max} 之间的数字`
  }
  return ''
}

function paramHintLines(param: AppParam) {
  const lines: string[] = []
  if (param.desc) lines.push(param.desc)
  if (param.type === 'secret') {
    lines.push('密钥只保存在软件自己文件夹里的 .env，不会写进说明书也不会回显明文。')
  } else if (param.type === 'number' && param.min !== undefined && param.max !== undefined) {
    lines.push(`允许范围：${param.min}～${param.max}${param.unit ? ' ' + param.unit : ''}`)
  }
  if (lines.length === 0) {
    if (param.type === 'select') lines.push('从预设方案中选择一项即可，保存后下次运行生效。')
    else if (param.type === 'switch') lines.push('开启或关闭这项功能，保存后下次运行生效。')
    else if (param.type === 'path') lines.push('点右侧「选择目录」直接挑文件夹，或粘贴路径。')
    else lines.push('按需填写参数值，保存后下次运行生效。')
  }
  return lines
}

type RowProps = {
  param: AppParam
  value: ParamValue | null
  dirty: boolean
  error: string
  writable: boolean
  configured: boolean
  onChange: (key: string, value: ParamValue | null) => void
  onPick: (param: AppParam) => void
  onSecretSave: (key: string, value: string) => Promise<void>
  onSecretClear: (key: string) => void
}

const ParamRow = memo(function ParamRow({
  param,
  value,
  dirty,
  error,
  writable,
  configured,
  onChange,
  onPick,
  onSecretSave,
  onSecretClear,
}: RowProps) {
  const [editing, setEditing] = useState(false)
  const [secret, setSecret] = useState('')
  const [secretError, setSecretError] = useState('')
  const [saving, setSaving] = useState(false)

  async function saveSecret() {
    if (secret.trim() === '') {
      setSecretError('密钥不能为空')
      return
    }
    setSaving(true)
    setSecretError('')
    try {
      await onSecretSave(param.key, secret)
      setSecret('')
      setEditing(false)
    } catch (error) {
      setSecretError(failureText(error, '保存密钥没有成功'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="paramRowWrap" data-error={error || undefined}>
      <div className="paramRow">
        <div className="paramLabel">
          <span className="paramName">
            <span>{param.label}</span>
            <HoverCard
              label={`${param.label}说明`}
              content={
                <div className="paramHoverHint">
                  <strong>{param.label}</strong>
                  {paramHintLines(param).map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              }
            >
              <button type="button" className="paramHelpBtn" aria-label={`查看「${param.label}」说明`}>
                <HelpCircle size={14} />
              </button>
            </HoverCard>
            {dirty && <i className="paramDirty" aria-label="改过还没保存" />}
          </span>
        </div>
        <div className="paramControl" data-type={param.type}>
          {(param.type === 'text' || param.type === 'path') && (
            <div className="paramInputRow">
              <Input
                value={typeof value === 'string' ? value : ''}
                disabled={!writable}
                placeholder={param.type === 'path' ? '选一个文件夹，或直接粘贴路径' : '填一个值'}
                onChange={(event) => onChange(param.key, event.target.value)}
              />
              {param.type === 'path' && (
                <Pill kind="outline" icon={<FolderOpen size={13} />} disabled={!writable} onClick={() => onPick(param)}>
                  选择目录
                </Pill>
              )}
            </div>
          )}
          {param.type === 'number' && (
            <div className="paramInputRow">
              <InputNumber
                ref={stepLabels(param.label)}
                value={typeof value === 'number' ? value : null}
                min={param.min}
                max={param.max}
                step={param.step ?? 1}
                disabled={!writable}
                status={error ? 'error' : undefined}
                onChange={(next) => onChange(param.key, next === null ? null : Number(next))}
              />
              {param.unit && <span className="paramUnit">{param.unit}</span>}
            </div>
          )}
          {param.type === 'switch' && (
            <div className="paramInputRow">
              <Switch
                className="paramSwitch"
                checked={value === true}
                disabled={!writable}
                onChange={(checked) => onChange(param.key, checked)}
                aria-label={param.label}
              />
              <span className="paramUnit">{value === true ? '已开启' : '已关闭'}</span>
            </div>
          )}
          {param.type === 'select' && (
            <PillSelect
              ariaLabel={param.label}
              value={typeof value === 'string' ? value : ''}
              disabled={!writable}
              onChange={(next) => onChange(param.key, next)}
              options={(param.options ?? []).map(([option, label]) => ({ value: option, label }))}
            />
          )}
          {param.type === 'secret' && (
            <div className="paramSecret">
              <PillStatus tone={configured ? 'success' : 'neutral'}>
                {configured ? '已配置 ••••••' : '未配置'}
              </PillStatus>
              <Pill kind="outline" disabled={!writable} onClick={() => setEditing((open) => !open)}>
                {configured ? '重新填写' : '填写'}
              </Pill>
              <Pill kind="ghost" disabled={!writable || !configured} onClick={() => onSecretClear(param.key)}>
                清空
              </Pill>
            </div>
          )}
        </div>
      </div>
      {param.type === 'secret' && editing && (
        <div className="secretEditor">
          <Input
            type="password"
            value={secret}
            placeholder="粘贴新的密钥"
            aria-label={param.label + ' 的新密钥'}
            status={secretError ? 'error' : undefined}
            onChange={(event) => {
              setSecret(event.target.value)
              setSecretError('')
            }}
          />
          <Pill kind="soft" loading={saving} disabled={!writable} onClick={() => void saveSecret()}>
            保存密钥
          </Pill>
          <Pill
            kind="ghost"
            onClick={() => {
              setEditing(false)
              setSecret('')
              setSecretError('')
            }}
          >
            取消
          </Pill>
        </div>
      )}
      {param.type === 'secret' && secretError && <p className="paramError">{secretError}</p>}
      {error && <p className="paramError">{error}</p>}
    </div>
  )
})

// 参数与配置：普通值落盘，密钥只写笼内 .env；脚本额外提供命令预览与带参运行。
export function ParamsPanel({
  appId,
  type,
  repository,
  writable,
  running,
  onSaved,
  onChanged,
}: {
  appId: string
  type: AppType
  repository: AgentTraceRepository
  writable: boolean
  running: boolean
  onSaved: () => void
  onChanged: () => void
}) {
  const [payload, setPayload] = useState<AppParamsPayload | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [secrets, setSecrets] = useState<Record<string, boolean>>({})
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedHint, setSavedHint] = useState<'' | 'running' | 'idle' | 'script'>('')
  const [busyAction, setBusyAction] = useState('')
  const [preview, setPreview] = useState<LaunchPreview | null>(null)
  const [clearing, setClearing] = useState('')
  const [toast, holder] = useToast()

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await repository.appParams(appId, signal)
        if (signal?.aborted) return
        setPayload(next)
        setSecrets(next.secrets)
        setDraft(
          Object.fromEntries(
            next.params.filter((param) => param.type !== 'secret').map((param) => [param.key, param.value ?? null]),
          ),
        )
        setDirty(new Set())
        setErrors({})
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取参数失败'))
      }
    },
    [repository, appId],
  )
  useEffect(() => {
    const controller = new AbortController()
    setPhase('loading')
    setPreview(null)
    setSavedHint('')
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const params = payload?.params ?? NO_PARAMS
  const adjustables = useMemo(() => params.filter((param) => param.type !== 'secret'), [params])
  const draftRef = useRef(draft)
  draftRef.current = draft

  const onChange = useCallback((key: string, value: ParamValue | null) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setDirty((current) => new Set(current).add(key))
    setSavedHint('')
  }, [])

  // 数字错误在每次输入后即时判定，保存按钮据此禁用。
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const param of adjustables) {
      if (param.type !== 'number') continue
      const problem = numberError(param, draft[param.key] ?? null)
      if (problem) next[param.key] = problem
    }
    setErrors(next)
  }, [adjustables, draft])

  const pick = useCallback(
    async (param: AppParam) => {
      if (!repository.pickDirectory) {
        toast('info', DEMO_PICK_HINT)
        return
      }
      try {
        const result = await repository.pickDirectory('param', {
          appId,
          paramKey: param.key,
          initialDir: typeof draftRef.current[param.key] === 'string' ? String(draftRef.current[param.key]) : undefined,
        })
        if (result.ok) onChange(param.key, result.path)
        else if (result.message) toast('info', result.message)
      } catch (error) {
        toast('error', plainText(failureText(error)))
      }
    },
    [repository, appId, onChange, toast],
  )

  const saveSecret = useCallback(
    async (key: string, value: string) => {
      await repository.setParamSecret(appId, key, value)
      setSecrets((current) => ({ ...current, [key]: true }))
      setSavedHint(type === 'script' ? 'script' : running ? 'running' : 'idle')
      toast('success', running ? '密钥已保存到笼内 .env，重启软件后生效' : '密钥已保存到笼内 .env')
      onChanged()
    },
    [repository, appId, type, running, toast, onChanged],
  )
  const clearSecret = useCallback(
    async (key: string) => {
      await repository.clearParamSecret(appId, key)
      setSecrets((current) => ({ ...current, [key]: false }))
      setClearing('')
      setSavedHint(type === 'script' ? 'script' : running ? 'running' : 'idle')
      toast('success', running ? '密钥已清空，重启软件后生效' : '密钥已清空')
      onChanged()
    },
    [repository, appId, type, running, toast, onChanged],
  )

  async function save() {
    if (!payload) return
    setSaving(true)
    setMessage('')
    try {
      const next = payload.params.map((param) =>
        param.type === 'secret' ? param : { ...param, value: draft[param.key] ?? param.value },
      )
      const updated = await repository.updateAppParams(appId, next)
      setPayload(updated)
      setSecrets(updated.secrets)
      setDirty(new Set())
      setSavedHint(type === 'script' ? 'script' : running ? 'running' : 'idle')
      onSaved()
      onChanged()
    } catch (error) {
      setMessage(failureText(error, '保存参数失败'))
    } finally {
      setSaving(false)
    }
  }

  async function act(action: 'restart' | 'start' | 'run') {
    setBusyAction(action)
    try {
      if (action === 'restart') {
        await repository.stopApp(appId)
        await repository.startApp(appId)
        toast('success', '已重启，新的参数已生效')
      } else if (action === 'start') {
        await repository.startApp(appId)
        toast('success', '已启动，新的参数已生效')
      } else {
        const result = await repository.runOnce(appId, { params: sanitize(draft) })
        toast(result.exitCode === 0 && !result.timedOut ? 'success' : 'warning', runResultText('脚本', result))
      }
      setSavedHint('')
      onChanged()
    } catch (error) {
      toast('error', plainText(failureText(error)))
    } finally {
      setBusyAction('')
    }
  }

  // 启动命令只在脚本上出现；表单变化 200ms 后再问后端，口径唯一在后端。
  useEffect(() => {
    if (type !== 'script' || adjustables.length === 0 || phase !== 'ready') return
    if (Object.keys(errors).length > 0) return
    const timer = window.setTimeout(() => {
      repository
        .previewLaunch(appId, sanitize(draft))
        .then(setPreview)
        .catch(() => setPreview(null))
    }, 200)
    return () => window.clearTimeout(timer)
  }, [type, adjustables.length, phase, appId, repository, draft, errors])

  async function copyCommand() {
    if (!preview) return
    const copied = await copyText(preview.command)
    toast(copied ? 'success' : 'error', copied ? '已复制启动命令' : '复制失败，请手动选中命令复制')
  }

  const errorCount = Object.keys(errors).length
  const canSave = writable && dirty.size > 0 && errorCount === 0 && !saving
  const clearingParam = params.find((param) => param.key === clearing)

  if (phase === 'failed') {
    return (
      <section className="detailSection paramsPanel">
        {holder}
        <h3>参数与配置</h3>
        <p className="paramError">{plainText(message)}</p>
      </section>
    )
  }
  if (phase === 'loading' || !payload || params.length === 0) {
    return null
  }

  return (
    <section className="detailSection paramsPanel">
      {holder}
      <div className="sectionHead">
        <h3>参数与配置</h3>
        <Hint title="参数与配置" points={SETUP_HINTS} label="参数与配置说明" />
      </div>
      <div className="paramList">
        {params.map((param) => (
          <ParamRow
            key={param.key}
            param={param}
            value={param.type === 'secret' ? null : (draft[param.key] ?? null)}
            dirty={dirty.has(param.key)}
            error={errors[param.key] ?? ''}
            writable={writable}
            configured={Boolean(secrets[param.key] ?? param.configured)}
            onChange={onChange}
            onPick={(item) => void pick(item)}
            onSecretSave={saveSecret}
            onSecretClear={setClearing}
          />
        ))}
      </div>
      {type === 'script' && params.length > 0 && (
        <div className="launchPreview">
          <div className="sectionHead">
            <h3>启动命令</h3>
            <Hint
              title="启动命令"
              points={['这是按上面的参数拼出来的完整命令，和你手动在命令行里运行的效果一样。']}
              label="启动命令说明"
            />
          </div>
          <pre className="mono">{preview?.command ?? '正在拼装启动命令…'}</pre>
          <div className="paramsActions">
            <Pill kind="outline" disabled={!preview} onClick={() => void copyCommand()}>
              复制启动命令
            </Pill>
            <Pill
              kind="soft"
              loading={busyAction === 'run'}
              disabled={!writable || errorCount > 0}
              onClick={() => void act('run')}
            >
              带着参数运行一次
            </Pill>
          </div>
        </div>
      )}
      <div className="paramsFooter">
        <Pill kind="soft" loading={saving} disabled={!canSave} onClick={() => void save()}>
          保存修改
        </Pill>
        {savedHint === 'running' && (
          <span className="paramsSaved">
            已保存。重启后生效。
            <Pill kind="outline" loading={busyAction === 'restart'} onClick={() => void act('restart')}>
              重启
            </Pill>
          </span>
        )}
        {savedHint === 'idle' && (
          <span className="paramsSaved">
            已保存。启动后生效。
            <Pill kind="outline" loading={busyAction === 'start'} onClick={() => void act('start')}>
              启动
            </Pill>
          </span>
        )}
        {savedHint === 'script' && <span className="paramsSaved">已保存。下次运行时生效。</span>}
        {message && <span className="paramError">{plainText(message)}</span>}
      </div>
      <Modal
        open={Boolean(clearing)}
        title={clearingParam ? `清空「${clearingParam.label}」？` : '清空密钥？'}
        interaction="confirm"
        onCancel={() => setClearing('')}
        onOk={() => void clearSecret(clearing)}
        okText="清空"
        cancelText="取消"
      >
        <p>清空后，这个软件将无法使用该密钥，需要重新填写。</p>
      </Modal>
    </section>
  )
}

function sanitize(draft: Draft): Record<string, ParamValue> {
  const output: Record<string, ParamValue> = {}
  for (const [key, value] of Object.entries(draft)) {
    if (value === null) continue
    output[key] = value
  }
  return output
}
