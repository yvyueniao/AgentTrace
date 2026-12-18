import dayjs from 'dayjs'
import { Segmented } from '../../components/primitives/ui'
import { Hint } from '../../components/overlays/hint'
import { Pill, PillStatus } from '../../components/patterns/kit'
import { formatBytes, typeLabel } from '../apps/format'
import { legendCounts } from './state'
import type { AppStateView } from '../apps/status'
import type { AppSummary, AppType, Approval } from '../../domain/agenttrace'

export type OfficeView = 'main' | 'top' | 'tour'
export type OfficeThemeMode = 'auto' | 'day' | 'night'
export type OfficeHover = { app: AppSummary; state: AppStateView; x: number; y: number }
export type OfficeRecent = { id: string; at: string; text: string }

const TYPE_DOT: Record<AppType, string> = {
  web_service: 'web',
  static_web: 'static',
  script: 'script',
  portable_exe: 'portable',
}

const VIEW_LABEL: Record<OfficeView, string> = { main: '主视角', top: '俯视', tour: '巡视' }

export function OfficeOverlay({
  apps,
  approvals,
  hidden,
  themeMode,
  onThemeMode,
  view,
  onView,
  recent,
  hover,
  onOpenApp,
  onOpenApprovals,
  onHoverClose,
  onAction,
  stageWidth,
}: {
  apps: AppSummary[]
  states: Map<string, AppStateView>
  approvals: Approval[]
  hidden: number
  themeMode: OfficeThemeMode
  onThemeMode: (mode: OfficeThemeMode) => void
  view: OfficeView
  onView: (view: OfficeView) => void
  recent: OfficeRecent[]
  hover: OfficeHover | null
  onOpenApp: (id: string) => void
  onOpenApprovals: () => void
  onHoverClose: () => void
  onAction: (app: AppSummary, action: 'start' | 'stop' | 'run') => void
  stageWidth: number
}) {
  const counts = legendCounts(apps)
  return (
    <>
      <div className="officeLegend">
        <div className="legendRow">
          <span>运行中 {counts.running}</span>
          <span>外部启动 {counts.external}</span>
          <span>需关注 {counts.attention}</span>
          <span>已关闭 {counts.stopped}</span>
          <span>久未使用 {counts.idle}</span>
          <span>待审批 {approvals.length}</span>
        </div>
        <div className="legendTypes">
          {(Object.keys(TYPE_DOT) as AppType[]).map((type) => (
            <span key={type} className="legendType">
              <i className="typeDot" data-type={type} aria-hidden="true" />
              {typeLabel(type)}
            </span>
          ))}
        </div>
      </div>

      <div className="officeTheme">
        <Segmented
          value={themeMode}
          onChange={(value) => onThemeMode(value as OfficeThemeMode)}
          options={[
            { value: 'auto', label: '自动' },
            { value: 'day', label: '白天' },
            { value: 'night', label: '深夜' },
          ]}
        />
      </div>

      <div className="officeRecent">
        <strong>最近动态</strong>
        {recent.length === 0 && <span className="recentEmpty">还没有操作记录</span>}
        {recent.map((entry) => (
          <span key={entry.id} className="recentLine">
            <time dateTime={entry.at}>{dayjs(entry.at).format('HH:mm')}</time>
            {entry.text}
          </span>
        ))}
      </div>

      <div className="officeView">
        <Segmented
          value={view}
          onChange={(value) => onView(value as OfficeView)}
          options={[
            { value: 'main', label: VIEW_LABEL.main },
            { value: 'top', label: VIEW_LABEL.top },
            { value: 'tour', label: VIEW_LABEL.tour },
          ]}
        />
      </div>

      {stageWidth > 900 && <p className="officeHint">拖动旋转 · 滚轮缩放 · 点小人看详情</p>}

      {hidden > 0 && (
        <div className="officeMore">
          <span>还有 {hidden} 个在卡片视图</span>
          <Hint
            title="还有更多软件"
            points={['3D 办公室一次最多显示 12 个软件，剩下的留在卡片视图里。', '切回卡片视图就能看到全部。']}
            label="更多软件说明"
          />
        </div>
      )}

      {approvals.length > 0 && (
        <button type="button" className="officeRobotTip" onClick={onOpenApprovals}>
          <PillStatus tone="accent">待审批</PillStatus>
          <span>{approvals.length} 条待处理</span>
        </button>
      )}

      {hover && (
        <div
          className="officeHoverCard"
          style={{ left: Math.min(hover.x + 14, Math.max(0, stageWidth - 248)), top: hover.y + 14 }}
          onPointerLeave={onHoverClose}
        >
          <header>
            <strong>{hover.app.name}</strong>
            <PillStatus tone={hover.state.needsAttention ? 'warning' : hover.state.running ? 'success' : 'neutral'}>
              {hover.state.label}
            </PillStatus>
          </header>
          <p className="hoverMeta">
            {typeLabel(hover.app.type)}
            {hover.state.detail ? ` · ${hover.state.detail}` : ''}
          </p>
          <p className="hoverMeta">占用 {formatBytes(hover.app.disk.totalBytes)}</p>
          <div className="hoverActions">
            {hover.state.running ? (
              <Pill kind="danger" onClick={() => onAction(hover.app, 'stop')}>
                {hover.state.kind === 'external' ? '接管并停止' : '停止'}
              </Pill>
            ) : hover.app.type === 'script' ? (
              <Pill kind="soft" onClick={() => onAction(hover.app, 'run')}>
                运行一次
              </Pill>
            ) : (
              <Pill kind="soft" onClick={() => onAction(hover.app, 'start')}>
                启动
              </Pill>
            )}
            <Pill kind="outline" onClick={() => onOpenApp(hover.app.id)}>
              查看详情
            </Pill>
          </div>
        </div>
      )}
    </>
  )
}
