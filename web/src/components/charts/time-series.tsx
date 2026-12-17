import { extent, point, validBounds, validTimes, type Axis } from './chart-model'
import './resource-trend.css'
import { useId, useRef, useState, useLayoutEffect, type PointerEvent } from 'react'
import { timeLabel, localStamp, zone, offset } from './chart-time'

export type Trace = {
  id: string
  name: string
  ink: string
  night: string
  dashed: boolean
  width: number
  values: (number | null)[]
}
export type PlotData = {
  axis: Axis
  times: number[]
  traces: Trace[]
  bounds: [number, number]
  ticks: '精简' | '自动' | '密集'
  seconds: boolean
  grid: boolean
  fill: boolean
  markers: boolean
}
export function caption(data: PlotData) {
  const { times } = data
  if (!times.length) return '暂无采样'
  const start = times[0]
  const end = times.at(-1)!
  const firstOffset = offset(start) === offset(end) ? '' : ' ' + offset(start)
  return localStamp(start) + firstOffset + ' 至 ' + localStamp(end) + ' · ' + zone + ' ' + offset(end)
}
export function statistics(line: Trace, axis: Axis) {
  const range = extent(line.values)
  const latest = line.values.at(-1) ?? null
  const first = line.values[0]
  const trend = latest === null || first === null ? '' : latest > first ? '上升' : latest === first ? '持平' : '下降'
  return {
    latest,
    trend,
    missing: line.values.filter((v) => v === null).length,
    range: range ? range[0].toFixed(axis.precision) + '–' + point(range[1], axis) : '无数据',
  }
}
export function runs(values: Trace['values']) {
  const segments: number[][] = []
  values.forEach((v, i) => {
    if (v === null) return
    if (!i || values[i - 1] === null) segments.push([])
    segments[segments.length - 1].push(i)
  })
  return segments
}
export function TimeSeriesChart(data: PlotData) {
  const { times, traces, bounds, axis } = data
  if (!times.length || !traces.length)
    return (
      <div className="chartPlaceholder" role="status">
        当前时段暂无采样
      </div>
    )
  if (
    !validBounds(bounds, axis) ||
    !validTimes(times) ||
    traces.some((t) => t.values.length !== times.length || t.values.some((v) => v !== null && !Number.isFinite(v)))
  )
    return (
      <div className="chartPlaceholder" role="alert">
        采样时间、数值或范围异常
      </div>
    )
  return <Plot key={times.length} {...data} />
}

function Plot({ times, traces, axis, bounds, ticks, seconds, grid, fill, markers }: PlotData) {
  const host = useRef<HTMLDivElement>(null)
  const [rect, resize] = useState({ width: 640, height: 320 })
  const [cursor, move] = useState<number | null>(null)
  const [pinned, pin] = useState(false)
  const id = useId()
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) resize({ width, height })
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  const { width: w, height: h } = rect
  const [low, high] = bounds
  const last = times.length - 1
  const crossDay = localStamp(times[0]).slice(0, 10) !== localStamp(times[last]).slice(0, 10)
  const yTicks = Array.from({ length: 5 }, (_, i) => {
    const value = low + ((high - low) * i) / 4
    const label = String(+value.toFixed(Math.min(14, axis.precision + 2)))
    return { value, label: label + axis.unit }
  })
  const left = Math.max(12, Math.min(w * 0.48, Math.max(45, ...yTicks.map(({ label }) => label.length * 8 + 12))))
  const right = seconds ? 34 : 26
  const inner = Math.max(1, w - left - right)
  const bottom = h - (crossDay ? 46 : 30)
  const start = times[0],
    duration = times[last] - start
  const timeX = (t: number) => left + inner * (duration ? (t - start) / duration : 0.5)
  const x = (i: number) => timeX(times[i])
  const y = (value: number) => 16 + ((bottom - 16) * (high - value)) / (high - low)
  const preferred = ticks === '精简' ? 3 : ticks === '密集' ? 10 : (times[last] - times[0]) % 360000 === 0 ? 6 : 5
  const spacing = ticks === '密集' ? (seconds ? 65 : 52) : ticks === '精简' ? 146 : 94
  const divisions = !last
    ? 0
    : Math.min(
        last,
        [10, 6, 5, 4, 3, 2].find((n) => (w >= 640 || n <= 2) && n <= preferred && inner / n >= spacing) ??
          (inner >= (seconds ? 130 : 104) ? 2 : 1),
      )
  const summary = traces
    .map((t) => {
      const { latest, trend, range, missing } = statistics(t, axis)
      return (
        t.name +
        ' 当前' +
        point(latest, axis) +
        '，范围' +
        range +
        '，' +
        trend +
        (missing ? '，缺失 ' + missing + ' 个采样' : '')
      )
    })
    .join('。')
  function locate(e: PointerEvent<HTMLDivElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    let lo = 0,
      hi = last
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (px < (x(mid) + x(mid + 1)) / 2) hi = mid
      else lo = mid + 1
    }
    return lo
  }
  function clear() {
    move(null)
    pin(false)
  }
  return (
    <div
      className="plot"
      tabIndex={0}
      ref={host}
      aria-label={summary + '。左右键逐点查看，按 Esc 取消定位'}
      role="group"
      onPointerMove={(e) => {
        if (!pinned && e.pointerType !== 'touch') move(locate(e))
      }}
      onPointerLeave={() => {
        if (!pinned) move(null)
      }}
      onPointerUp={(e) => {
        const i = locate(e)
        if (pinned && cursor === i) clear()
        else {
          e.currentTarget.focus({ preventScroll: true })
          move(i)
          pin(true)
        }
      }}
      onBlur={clear}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && cursor !== null) {
          e.stopPropagation()
          clear()
        }
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          pin(true)
          move(
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? last
                : Math.min(last, Math.max(0, (cursor ?? last) + (e.key === 'ArrowLeft' ? -1 : 1))),
          )
        }
      }}
    >
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <clipPath id={id}>
            <rect x={left - 1} y={15} width={inner + 2} height={bottom - 14} />
          </clipPath>
        </defs>
        {yTicks.map(({ value, label }, i) => {
          return (
            <g key={i}>
              {grid && (
                <line
                  x1={left}
                  x2={w - right}
                  y1={y(value)}
                  y2={y(value)}
                  stroke="var(--plot-grid, var(--line))"
                  strokeDasharray="4 4"
                />
              )}
              <text
                x={left - 7}
                y={y(value) + 4}
                textAnchor="end"
                textLength={label.length * 8 > left - 10 ? left - 10 : undefined}
                lengthAdjust="spacingAndGlyphs"
              >
                {label}
              </text>
            </g>
          )
        })}
        {Array.from({ length: divisions + 1 }, (_, k) => {
          const time = divisions ? start + (duration * k) / divisions : start
          return (
            <text key={k} x={timeX(time)} y={bottom + 23} textAnchor="middle">
              {timeLabel(time, seconds)}
              {crossDay && (
                <tspan x={timeX(time)} dy={15}>
                  {localStamp(time).slice(5, 10)}
                </tspan>
              )}
            </text>
          )
        })}
        <g clipPath={'url(#' + id + ')'}>
          {traces.map((trace, k) => {
            const gid = id + '-shade-' + k
            return (
              <g
                key={trace.id}
                className="traceLine"
                style={{ '--ink': trace.ink, '--night': trace.night } as React.CSSProperties}
                data-ink={trace.ink}
              >
                <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="currentColor" stopOpacity=".13" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
                {runs(trace.values).map((run) => {
                  const start = run[0],
                    end = run[run.length - 1]
                  const points = run.map((i) => x(i) + ',' + y(trace.values[i]!)).join(' ')
                  return start === end ? (
                    <circle key={start} cx={x(start)} cy={y(trace.values[start]!)} r={3} fill="currentColor" />
                  ) : (
                    <g key={start}>
                      {fill && (
                        <polygon
                          points={x(start) + ',' + bottom + ' ' + points + ' ' + x(end) + ',' + bottom}
                          fill={'url(#' + gid + ')'}
                        />
                      )}
                      <polyline
                        points={points}
                        stroke="currentColor"
                        strokeWidth={trace.width}
                        strokeDasharray={trace.dashed ? '6 4' : undefined}
                        strokeLinejoin="round"
                        fill="none"
                      />
                      {markers &&
                        run.map((i) => (
                          <circle
                            key={i}
                            cx={x(i)}
                            cy={y(trace.values[i]!)}
                            r={trace.width / 2 + 1.5}
                            fill="currentColor"
                          />
                        ))}
                    </g>
                  )
                })}
                {cursor !== null && trace.values[cursor] !== null && (
                  <circle data-cursor="" cx={x(cursor)} cy={y(trace.values[cursor]!)} r={4} fill="currentColor" />
                )}
              </g>
            )
          })}
        </g>
        {cursor !== null && (
          <line
            data-cursor=""
            x1={x(cursor)}
            x2={x(cursor)}
            y1={16}
            y2={bottom}
            stroke="var(--color-text-tertiary)"
            strokeDasharray="3 3"
          />
        )}
      </svg>
      {cursor !== null && (
        <div
          role="status"
          className="tip"
          style={{ left: Math.max(0, Math.min(w - 176, x(cursor) + (cursor > last / 2 ? -178 : 10))) }}
        >
          <b>{localStamp(times[cursor]).slice(5)}</b>
          {offset(times[0]) !== offset(times[last]) && <div>{offset(times[cursor])}</div>}
          {traces.map((t) => (
            <div key={t.id}>
              {t.name}　{point(t.values[cursor], axis)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
