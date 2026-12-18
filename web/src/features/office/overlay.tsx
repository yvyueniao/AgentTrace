import dayjs from 'dayjs'
import { AlertTriangle, ExternalLink, Moon, Play, ShieldAlert, Square } from 'lucide-react'
import type { RefObject } from 'react'
import { Hint } from '../../components/overlays/hint'
import { Pill } from '../../components/patterns/kit'
import { formatBytes, typeLabel } from '../apps/format'
import { scenePalette, type SceneTheme } from './scene-palette'
import { labelText, legendCounts, resolveAppState } from './state'
import type { AppStateView } from '../apps/status'
import type { AppSummary, AppType, Approval } from '../../domain/agenttrace'

export type OfficeView = 'main' | 'top' | 'tour' | 'free'
export type OfficeThemeMode = 'auto' | 'day' | 'night'
export type OfficeRecent = { id: string; at: string; text: string }

const TYPES: AppType[] = ['web_service', 'static_web', 'script', 'portable_exe']
const VIEWS: { value: OfficeView; label: string }[] = [
  { value: 'main', label: '主视角' },
  { value: 'top', label: '俯视' },
  { value: 'tour', label: '巡视' },
]
const THEMES: { value: OfficeThemeMode; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'day', label: '白天' },
  { value: 'night', label: '深夜' },
]

// 覆盖层：图例、昼夜开关、最近动态、视角胶囊、操作提示与悬浮快捷卡。
export function OfficeOverlay({
  apps,
  states,
  approvals,
  hidden,
  themeMode,
  onThemeMode,
  view,
  onView,
  recent,
  hoverId,
  quickRef,
  sceneTheme,
  onOpenApp,
  onHoverKeep,
  onHoverClose,
  onAction,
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
  hoverId: string | null
  quickRef: RefObject<HTMLDivElement | null>
  sceneTheme: SceneTheme
  onOpenApp: (id: string) => void
  onHoverKeep: () => void
  onHoverClose: () => void
  onAction: (app: AppSummary, action: 'start' | 'stop' | 'run') => void
}) {
  const counts = legendCounts(apps)
  // 形态圆点与小人的衬衫同色：都取自场景色板。
  const kindColor = (type: AppType) => scenePalette[sceneTheme].kind[type]
  const hovered = hoverId ? (apps.find((app) => app.id === hoverId) ?? null) : null
  const hoveredState = hovered ? (states.get(hovered.id) ?? resolveAppState(hovered)) : null
  return (
    <>
      <div className="officeLegend" aria-label="图例">
        <div className="legendRow">
          <span className="legendChip" data-tone="success">
            <Play size={11} strokeWidth={2.2} aria-hidden="true" />
            运行中 {counts.running}
          </span>
          <span className="legendChip" data-tone="info">
            <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
            外部启动 {counts.external}
          </span>
          <span className="legendChip" data-tone="warning">
            <AlertTriangle size={11} strokeWidth={2} aria-hidden="true" />
            需关注 {counts.attention}
          </span>
          <span className="legendChip" data-tone="muted">
            <Square size={10} strokeWidth={2} aria-hidden="true" />
            已关闭 {counts.stopped}
          </span>
          <span className="legendChip" data-tone="idle">
            <Moon size={11} strokeWidth={2} aria-hidden="true" />
            久未使用 {counts.idle}
          </span>
          {approvals.length > 0 && (
            <span className="legendChip" data-tone="accent">
              <ShieldAlert size={11} strokeWidth={2} aria-hidden="true" />
              待审批 {approvals.length}
            </span>
          )}
        </div>
        <div className="legendRow">
          {TYPES.map((type) => (
            <span key={type} className="legendChip" data-tone="kind">
              <i style={{ background: kindColor(type) }} aria-hidden="true" />
              {typeLabel(type)}
            </span>
          ))}
        </div>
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
      </div>

      <div className="officeCtl" role="group" aria-label="灯光">
        {THEMES.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={themeMode === item.value}
            onClick={() => onThemeMode(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="officeFeed" aria-live="off">
        <strong>最近动态</strong>
        {recent.length === 0 ? (
          <p>还没有操作记录</p>
        ) : (
          recent.map((entry) => (
            <p key={entry.id}>
              <time dateTime={entry.at}>{dayjs(entry.at).format('HH:mm')}</time>
              {entry.text}
            </p>
          ))
        )}
      </div>

      <div className="officeViews" role="group" aria-label="视角">
        {VIEWS.map((item) => (
          <button key={item.value} type="button" aria-pressed={view === item.value} onClick={() => onView(item.value)}>
            {item.label}
          </button>
        ))}
      </div>

      <p className="officeHint">拖动旋转 · 滚轮缩放 · 悬停名字看速览 · 点小人看详情</p>

      {hovered && hoveredState && (
        <div className="officeQuick" ref={quickRef} onPointerEnter={onHoverKeep} onPointerLeave={onHoverClose}>
          <div className="quickHead">
            <i style={{ background: kindColor(hovered.type) }} aria-hidden="true" />
            <strong>{hovered.name}</strong>
            <span>{typeLabel(hovered.type)}</span>
          </div>
          <div className="quickRow">
            <span>状态</span>
            <b>{labelText(hovered, hoveredState)}</b>
          </div>
          <div className="quickRow">
            <span>磁盘占用</span>
            <b>{formatBytes(hovered.disk.totalBytes)}</b>
          </div>
          <div className="quickActions">
            {hoveredState.running ? (
              <Pill kind="danger-outline" onClick={() => onAction(hovered, 'stop')}>
                {hoveredState.kind === 'external' ? '接管并停止' : '停止'}
              </Pill>
            ) : hovered.type === 'script' ? (
              <Pill kind="solid" onClick={() => onAction(hovered, 'run')}>
                运行一次
              </Pill>
            ) : (
              <Pill kind="solid" onClick={() => onAction(hovered, 'start')}>
                启动
              </Pill>
            )}
            <Pill kind="outline" onClick={() => onOpenApp(hovered.id)}>
              查看详情
            </Pill>
          </div>
        </div>
      )}
    </>
  )
}
