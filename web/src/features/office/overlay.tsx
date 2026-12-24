import dayjs from 'dayjs'
import { AlertTriangle, Building2, ExternalLink, Moon, Play, ShieldAlert, Square } from 'lucide-react'
import { useEffect, useRef, type RefObject } from 'react'
import { Pill } from '../../components/patterns/kit'
import { formatBytes, typeLabel } from '../apps/format'
import { FLOOR_CAPACITY } from './layout'
import type { ScenePalette } from './scene-palette'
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

// 覆盖层：图例、昼夜开关、电梯楼层条、最近动态、视角胶囊、操作提示与悬浮快捷卡。
export function OfficeOverlay({
  apps,
  states,
  approvals,
  floor,
  floors,
  onFloor,
  themeMode,
  onThemeMode,
  view,
  onView,
  recent,
  hoverId,
  quickRef,
  palette,
  onOpenApp,
  onHoverKeep,
  onHoverClose,
  onAction,
}: {
  apps: AppSummary[]
  states: Map<string, AppStateView>
  approvals: Approval[]
  floor: number
  floors: AppSummary[][]
  onFloor: (floor: number) => void
  themeMode: OfficeThemeMode
  onThemeMode: (mode: OfficeThemeMode) => void
  view: OfficeView
  onView: (view: OfficeView) => void
  recent: OfficeRecent[]
  hoverId: string | null
  quickRef: RefObject<HTMLDivElement | null>
  palette: ScenePalette
  onOpenApp: (id: string) => void
  onHoverKeep: () => void
  onHoverClose: () => void
  onAction: (app: AppSummary, action: 'start' | 'stop' | 'run') => void
}) {
  const counts = legendCounts(apps)
  const kindColor = (type: AppType) => palette.kind[type]
  const hovered = hoverId ? (apps.find((app) => app.id === hoverId) ?? null) : null
  const hoveredState = hovered ? (states.get(hovered.id) ?? resolveAppState(hovered)) : null
  const currentFloorApps = floors[floor - 1] ?? []
  const elevListRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const active = elevListRef.current?.querySelector<HTMLButtonElement>("button[aria-pressed='true']")
    active?.scrollIntoView({ block: 'nearest' })
  }, [floor, floors.length])
  const floorList = floors
    .map((list, idx) => {
      const floorNum = idx + 1
      let hasError = false
      let hasWarn = false
      for (const item of list) {
        const st = states.get(item.id) ?? resolveAppState(item)
        if (st.kind === 'failed') hasError = true
        else if (st.kind === 'write-alert') hasWarn = true
      }
      return { floorNum, count: list.length, hasError, hasWarn }
    })
    .reverse()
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
      </div>

      <div className="officeElevator" role="group" aria-label="楼层电梯">
        <span className="elevHeader">
          <Building2 size={12} aria-hidden="true" />
          {floors.length > 1 ? `${floors.length} 层` : '楼层'}
        </span>
        <div
          className="elevList"
          ref={elevListRef}
          onWheel={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {floorList.map((item) => (
            <button
              key={item.floorNum}
              type="button"
              className="elevBtn"
              aria-pressed={floor === item.floorNum}
              onClick={() => onFloor(item.floorNum)}
            >
              <strong>{item.floorNum}F</strong>
              <span>{item.count > 0 ? `${item.count}/${FLOOR_CAPACITY}` : '预留'}</span>
              {(item.hasError || item.hasWarn) && (
                <i
                  className="elevDot"
                  data-tone={item.hasError ? 'error' : 'warning'}
                  aria-label={item.hasError ? '该层有报错软件' : '该层有写入提醒'}
                />
              )}
            </button>
          ))}
        </div>
      </div>

      {currentFloorApps.length === 0 && floor > 1 && (
        <div className="officeEmptyFloor" role="status">
          <strong>{floor}F 扩展办公区（预留中）</strong>
          <span>每层最多容纳 {FLOOR_CAPACITY} 个软件，1F 满员后新装软件会自动入驻这里。</span>
          <Pill kind="soft" onClick={() => onFloor(1)}>
            回到 1F
          </Pill>
        </div>
      )}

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
