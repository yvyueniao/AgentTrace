import { Segmented } from '../../components/primitives/ui'
import { Hint } from '../../components/overlays/hint'
import { formatBytes, formatMemory, splitSize, typeLabel } from './format'
import type { ReactNode } from 'react'
import type { summarizeApps } from './status'
import type { AppType } from '../../domain/agenttrace'

export type AppsFilter = 'all' | 'running' | 'attention'

const TYPES: AppType[] = ['web_service', 'static_web', 'script', 'portable_exe']

type Props = {
  summary: ReturnType<typeof summarizeApps>
  filter: AppsFilter
  sort: 'disk' | null
  onFilter: (next: AppsFilter) => void
  onSort: (next: 'disk' | null) => void
  view: 'cards' | 'office'
  onView: (next: 'cards' | 'office') => void
  showViewSwitch: boolean
}

function MetricCard({
  label,
  value,
  unit,
  sub,
  tone,
  active,
  hint,
  onClick,
}: {
  label: string
  value: string
  unit: string
  sub: ReactNode
  tone: 'neutral' | 'success' | 'warning'
  active: boolean
  hint: { title: string; points: string[] }
  onClick: () => void
}) {
  return (
    <div className="metricCard" data-active={active || undefined}>
      <button type="button" className="metricHit" aria-pressed={active} aria-label={`${label} ${value} ${unit}`} onClick={onClick} />
      <div className="metricTop">
        <span className="metricLabel">{label}</span>
        <span className="metricDot" data-tone={tone} aria-hidden="true" />
      </div>
      <div className="metricValue">
        {value}
        <small>{unit}</small>
      </div>
      <div className="metricSub">{sub}</div>
      <span className="metricHint">
        <Hint title={hint.title} points={hint.points} label={label + ' 说明'} />
      </span>
    </div>
  )
}

// 首页紧凑总览条：4 张等分指标卡，点击即筛选 / 排序。
export function OverviewBar({ summary, filter, sort, onFilter, onSort, view, onView, showViewSwitch }: Props) {
  const { total, byType, running, runningMemMB, attention, failed, writeAlert, diskBytes, idle } = summary
  const size = splitSize(formatBytes(diskBytes))
  return (
    <div className="overviewBar">
      <div className="overviewCards">
        <MetricCard
          label="全部托管"
          value={String(total)}
          unit="个"
          tone="neutral"
          active={filter === 'all' && sort === null}
          onClick={() => {
            onFilter('all')
            onSort(null)
          }}
          sub={
            <span className="typeCells">
              {TYPES.map((type) => (
                <span key={type} className="typeCell" title={typeLabel(type)}>
                  <i className="typeDot" data-type={type} aria-hidden="true" />
                  {byType[type]}
                </span>
              ))}
            </span>
          }
          hint={{
            title: '全部托管',
            points: [
              '本机托管的软件总数。后面四个小方块是 4 类形态各几个。',
              TYPES.map((type) => `${typeLabel(type)} ${byType[type]}`).join(' · '),
            ],
          }}
        />
        <MetricCard
          label="运行中"
          value={String(running)}
          unit="个"
          tone="success"
          active={filter === 'running'}
          onClick={() => onFilter('running')}
          sub={`合计 ${formatMemory(running === 0 ? 0 : runningMemMB)}`}
          hint={{
            title: '运行中',
            points: ['正在运行的软件，包括不是由 AgentTrace 启动的。后面是它们合计占用的内存。'],
          }}
        />
        <MetricCard
          label="需关注"
          value={String(attention)}
          unit="个"
          tone={attention > 0 ? 'warning' : 'success'}
          active={filter === 'attention'}
          onClick={() => onFilter('attention')}
          sub={attention > 0 ? `失败 ${failed} · 写入活动异常 ${writeAlert}` : '全部正常'}
          hint={{
            title: '需关注',
            points: [
              '启动失败，或运行中写入活动异常的软件。',
              attention > 0 ? `启动异常 ${failed} 个，写入活动异常 ${writeAlert} 个。` : '现在没有需要关注的软件。',
            ],
          }}
        />
        <MetricCard
          label="磁盘总占用"
          value={size.value}
          unit={size.unit}
          tone="neutral"
          active={sort === 'disk'}
          onClick={() => onSort(sort === 'disk' ? null : 'disk')}
          sub={`久未使用 ${idle}`}
          hint={{
            title: '磁盘总占用',
            points: ['托管目录一共占用的磁盘空间。后面是超过 14 天没用过的软件数量。'],
          }}
        />
      </div>
      {showViewSwitch && (
        <div className="overviewView">
          <Segmented
            value={view}
            onChange={(value) => onView(value as 'cards' | 'office')}
            options={[
              { value: 'cards', label: '卡片视图' },
              { value: 'office', label: '3D 办公室' },
            ]}
          />
        </div>
      )}
    </div>
  )
}
