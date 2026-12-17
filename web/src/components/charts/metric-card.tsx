import type { ReactNode } from 'react'
import { Card } from '../primitives/ui'
import { extent, type Axis } from './chart-model'
import { lineColor } from './chart-view'
import { runs } from './time-series'

export function MetricCard({
  name,
  icon,
  axis,
  values,
  color,
}: {
  name: string
  icon: ReactNode
  axis: Axis
  values: (number | null)[]
  color: number
}) {
  const data = values.map((v) => (Number.isFinite(v) ? v : null))
  const range = extent(data)
  const [low, high] = range ?? [0, 0]
  const latest = data.at(-1)
  const x = (i: number) => (data.length === 1 ? 50 : (i * 100) / (data.length - 1))
  const y = (i: number) => (high === low ? 16 : 28 - ((data[i]! - low) * 23) / (high - low))
  return (
    <Card className="metric">
      <div>
        {icon}
        {name}
      </div>
      <div>
        <strong>
          {latest == null ? (
            '缺失'
          ) : (
            <>
              {latest.toFixed(axis.precision)}
              <small>{axis.unit}</small>
            </>
          )}
        </strong>
        {range && (
          <span className="traceLine" style={lineColor(color)}>
            <svg className="spark" viewBox="0 0 100 32" aria-hidden="true" preserveAspectRatio="none">
              {runs(data).map((segment) =>
                segment.length === 1 ? (
                  <circle key={segment[0]} cx={x(segment[0])} cy={y(segment[0])} r={2} fill="currentColor" />
                ) : (
                  <polyline
                    key={segment[0]}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    points={segment.map((i) => x(i) + ',' + y(i)).join(' ')}
                  />
                ),
              )}
            </svg>
          </span>
        )}
      </div>
    </Card>
  )
}
