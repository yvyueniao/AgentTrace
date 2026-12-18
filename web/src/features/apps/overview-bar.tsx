import { AlertTriangle, CheckCircle2, HardDrive, LayoutGrid, Play } from 'lucide-react'
import { Hint, HoverCard } from '../../components/overlays/hint'
import { diskSegments, formatBytes, formatMemory, splitSize, typeLabel } from './format'
import { TYPE_ICONS } from './type-icon'
import type { ReactNode } from 'react'
import type { summarizeApps } from './status'
import type { AppType } from '../../domain/agenttrace'

export type AppsFilter = 'all' | 'running' | 'attention'

const TYPES: AppType[] = ['web_service', 'static_web', 'script', 'portable_exe']
const RING_R = 14
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_R

type Props = {
  summary: ReturnType<typeof summarizeApps>
  filter: AppsFilter
  sort: 'disk' | null
  onFilter: (next: AppsFilter) => void
  onSort: (next: 'disk' | null) => void
}

function DiskMiniRing({
  programBytes,
  dataBytes,
  logBytes,
}: {
  programBytes: number
  dataBytes: number
  logBytes: number
}) {
  const total = programBytes + dataBytes + logBytes
  if (total <= 0) {
    return (
      <svg className="diskRing" viewBox="0 0 36 36" aria-hidden="true">
        <circle className="ringTrack" cx="18" cy="18" r={RING_R} />
      </svg>
    )
  }
  const slices = [
    { key: 'ringProgram', bytes: programBytes },
    { key: 'ringData', bytes: dataBytes },
    { key: 'ringLogs', bytes: logBytes },
  ].filter((item) => item.bytes > 0)

  let offset = 0
  return (
    <svg className="diskRing" viewBox="0 0 36 36" aria-hidden="true">
      <circle className="ringTrack" cx="18" cy="18" r={RING_R} />
      {slices.map((slice) => {
        const len = (slice.bytes / total) * RING_CIRCUMFERENCE
        const dashOffset = -offset
        offset += len
        return (
          <circle
            key={slice.key}
            className={slice.key}
            cx="18"
            cy="18"
            r={RING_R}
            strokeDasharray={`${len.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`}
            strokeDashoffset={dashOffset.toFixed(2)}
          />
        )
      })}
    </svg>
  )
}

function MetricCard({
  statKey,
  icon,
  label,
  value,
  unit,
  sub,
  extra,
  active,
  hint,
  onClick,
}: {
  statKey: 'all' | 'running' | 'attention' | 'ok' | 'disk'
  icon: ReactNode
  label: string
  value: string
  unit: string
  sub: ReactNode
  extra?: ReactNode
  active: boolean
  hint: { title: string; points: string[] }
  onClick: () => void
}) {
  return (
    <div className="metricCard" data-stat={statKey} data-active={active || undefined}>
      <button
        type="button"
        className="metricHit"
        aria-pressed={active}
        aria-label={`${label} ${value} ${unit}`}
        onClick={onClick}
      />
      <span className="metricIcon" aria-hidden="true">
        {icon}
      </span>
      <div className="metricBody">
        <span className="metricLabel">{label}</span>
        <div className="metricValue">
          <strong>{value}</strong>
          <small>{unit}</small>
        </div>
        <div className="metricSub">{sub}</div>
      </div>
      {extra}
      <span className="metricHint">
        <Hint title={hint.title} points={hint.points} label={label + ' 说明'} />
      </span>
    </div>
  )
}

// 首页顶部 4 张轻拟物统计卡：点击即筛选 / 排序。
export function OverviewBar({ summary, filter, sort, onFilter, onSort }: Props) {
  const {
    total,
    byType,
    running,
    runningMemMB,
    attention,
    failed,
    writeAlert,
    diskBytes,
    diskProgramBytes,
    diskDataBytes,
    diskLogBytes,
    idle,
  } = summary
  const size = splitSize(formatBytes(diskBytes))
  return (
    <div className="overviewCards">
      <MetricCard
        statKey="all"
        icon={<LayoutGrid size={18} strokeWidth={1.75} />}
        label="全部软件"
        value={String(total)}
        unit="个"
        active={filter === 'all' && sort === null}
        onClick={() => {
          onFilter('all')
          onSort(null)
        }}
        sub={
          <span className="typeCells">
            {TYPES.map((type) => {
              const Icon = TYPE_ICONS[type]
              return (
                <span key={type} className="typeMini" data-type={type} title={`${typeLabel(type)} ${byType[type]} 个`}>
                  <span className="typeMiniBadge" aria-hidden="true">
                    <Icon size={11} strokeWidth={1.8} />
                  </span>
                  <span>{byType[type]}</span>
                </span>
              )
            })}
          </span>
        }
        hint={{
          title: '全部软件',
          points: [
            '本机托管的软件总数，点一下这里可以显示全部软件。',
            TYPES.map((type) => `${typeLabel(type)} ${byType[type]}`).join(' · '),
          ],
        }}
      />
      <MetricCard
        statKey="running"
        icon={<Play size={18} strokeWidth={1.75} />}
        label="运行中"
        value={String(running)}
        unit="个"
        active={filter === 'running'}
        onClick={() => onFilter(filter === 'running' ? 'all' : 'running')}
        sub={running > 0 ? `合计 ${formatMemory(runningMemMB)} 内存` : '暂无运行中'}
        hint={{
          title: '运行中',
          points: ['正在运行的软件，包括从其他地方自己打开的。后面是合计内存。'],
        }}
      />
      <MetricCard
        statKey={attention > 0 ? 'attention' : 'ok'}
        icon={
          attention > 0 ? <AlertTriangle size={18} strokeWidth={1.75} /> : <CheckCircle2 size={18} strokeWidth={1.75} />
        }
        label="需关注"
        value={String(attention)}
        unit="个"
        active={filter === 'attention'}
        onClick={() => onFilter(filter === 'attention' ? 'all' : 'attention')}
        sub={attention > 0 ? `失败 ${failed} · 写入异常 ${writeAlert}` : '全部正常'}
        hint={{
          title: '需关注',
          points: [
            '启动失败，或运行中大量写入文件的软件。',
            attention > 0 ? `启动异常 ${failed} 个，写入活动异常 ${writeAlert} 个。` : '现在没有需要关注的软件。',
          ],
        }}
      />
      <MetricCard
        statKey="disk"
        icon={<HardDrive size={18} strokeWidth={1.75} />}
        label="磁盘占用"
        value={size.value}
        unit={size.unit}
        active={sort === 'disk'}
        onClick={() => onSort(sort === 'disk' ? null : 'disk')}
        sub={`久未使用 ${idle} 个`}
        extra={
          <span className="diskRingWrap">
            <HoverCard
              label="查看磁盘空间构成"
              content={
                <div className="atPopBody">
                  <strong>磁盘占用构成 · 共 {formatBytes(diskBytes)}</strong>
                  <dl className="occupancyList">
                    {diskSegments({
                      programBytes: diskProgramBytes,
                      dataBytes: diskDataBytes,
                      logBytes: diskLogBytes,
                    }).map((segment) => (
                      <div key={segment.key}>
                        <dt>
                          <span className="occupancyLabel">
                            <i className="occupancyDot" data-seg={segment.key} aria-hidden="true" />
                            {segment.label}
                          </span>
                        </dt>
                        <dd>
                          {formatBytes(segment.bytes)}
                          <em>{((segment.bytes / Math.max(1, diskBytes)) * 100).toFixed(0)}%</em>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              }
            >
              <DiskMiniRing programBytes={diskProgramBytes} dataBytes={diskDataBytes} logBytes={diskLogBytes} />
            </HoverCard>
          </span>
        }
        hint={{
          title: '磁盘占用',
          points: ['托管目录一共占用的空间，右侧圆环按程序 / 我的数据 / 运行记录比例显示。点击按占用从大到小排序。'],
        }}
      />
    </div>
  )
}
