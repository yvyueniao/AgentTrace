import type { CSSProperties } from 'react'
import { fitBounds, point, type Axis, type Samples } from '../../components/charts/chart-model'
import { colors } from '../../components/charts/chart-view'
import { TimeSeriesChart, type PlotData, type Trace } from '../../components/charts/time-series'

export type TrendSeries = { id: string; name: string; color: number }

// 复用底座的轻量 SVG 趋势图：一张图只有一条纵轴，单位不同的指标拆成两张图。
export function TrendChart({
  title,
  axis,
  series,
  samples,
  note,
}: {
  title: string
  axis: Axis
  series: TrendSeries[]
  samples: Samples
  note?: string
}) {
  const { times } = samples
  const traces: Trace[] = series.map((item) => ({
    id: item.id,
    name: item.name,
    ink: colors[item.color][1],
    night: colors[item.color][2],
    dashed: false,
    width: 2,
    values: samples.values[item.id] ?? times.map(() => null),
  }))
  const data: PlotData = {
    axis,
    times,
    traces,
    bounds: fitBounds(
      traces.flatMap((trace) => trace.values),
      axis,
    ),
    ticks: '自动',
    seconds: false,
    grid: true,
    fill: true,
    markers: false,
  }
  return (
    <figure className="trendChart">
      <figcaption>{title}</figcaption>
      <div className="trendLegend">
        {traces.map((trace) => (
          <span key={trace.id}>
            <i className="traceLine" style={{ '--ink': trace.ink, '--night': trace.night } as CSSProperties} />
            {trace.name}
            <strong>{point(trace.values.at(-1), axis)}</strong>
          </span>
        ))}
      </div>
      <div className="plotSurface">
        <TimeSeriesChart {...data} />
      </div>
      {note && <p className="trendNote">{note}</p>}
    </figure>
  )
}
