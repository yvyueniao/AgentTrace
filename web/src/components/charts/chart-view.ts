import { fitBounds, rangeLabel, validBounds, validTimes, type ChartDefinition, type Samples } from './chart-model.ts'
import type { PlotData, Trace } from './time-series'

export const colors = [
  ['蓝', '#2563eb', '#93c5fd'],
  ['绿', '#047857', '#6ee7b7'],
  ['紫', '#7c3aed', '#c4b5fd'],
  ['橙', '#b45309', '#fcd34d'],
  ['玫红', '#be185d', '#f9a8d4'],
  ['青', '#0e7490', '#67e8f9'],
] as const

export function lineColor(index: number) {
  return { '--ink': colors[index][1], '--night': colors[index][2] } as React.CSSProperties
}

export type LineStyle = { id: string; color: number; dashed: boolean; width: number }
export type View = Pick<PlotData, 'ticks' | 'seconds' | 'grid' | 'fill' | 'markers'> & {
  span: number
  bounds: PlotData['bounds'] | null
  fit: boolean
  visible: boolean[]
  lines: LineStyle[]
}
export function defaultView(definition: ChartDefinition): View {
  const { series, axis, periods, initialSpan } = definition
  const lines = series.map(({ id, color, dashed = false }) => ({ id, color, dashed, width: 2 }))
  if (
    !series.length ||
    new Set(series.map((s) => s.id)).size !== series.length ||
    lines.some((l) => !l.id || !Number.isInteger(l.color) || !colors[l.color]) ||
    conflictingLines(lines) ||
    !validBounds(axis.domain, axis) ||
    !Number.isInteger(axis.precision) ||
    axis.precision < 0 ||
    axis.precision > 12 ||
    !periods.includes(initialSpan) ||
    periods.some((p) => !Number.isFinite(p) || p <= 0)
  ) {
    throw new Error('请检查图表的系列、轴范围、精度和时间选项')
  }
  return {
    span: initialSpan,
    bounds: null,
    fit: false,
    visible: series.map(() => true),
    ticks: '自动',
    seconds: false,
    grid: true,
    fill: true,
    markers: false,
    lines,
  }
}

export function conflictingLines(lines: LineStyle[]) {
  return new Set(lines.map((l) => l.color + ':' + l.dashed)).size !== lines.length
}

export function readView(key: string, definition: ChartDefinition): View {
  const defaults = defaultView(definition)
  const trendIds = defaults.lines.map((l) => l.id)
  if (!key) return defaults
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!saved) return defaults
    // Earlier profiles contain only span, bounds and visibility.
    const v: View = { ...defaults, ...saved }
    // Positional profiles are meaningful only when the caller supplies their original order.
    const ids = saved.lines?.some((l: LineStyle) => l.id !== undefined)
      ? v.lines.map((l) => l.id)
      : (definition.legacyOrder ?? [])
    const b = v.bounds
    if (
      definition.periods.includes(v.span) &&
      Array.isArray(v.visible) &&
      ids.length === trendIds.length &&
      v.visible.length === ids.length &&
      trendIds.every((id) => ids.includes(id)) &&
      v.visible.every((x) => typeof x === 'boolean') &&
      v.visible.some(Boolean) &&
      (b === null || validBounds(b, definition.axis)) &&
      ['自动', '精简', '密集'].includes(v.ticks) &&
      [v.fit, v.seconds, v.grid, v.fill, v.markers].every((x) => typeof x === 'boolean') &&
      Array.isArray(v.lines) &&
      v.lines.length === ids.length &&
      v.lines.every(
        (l) =>
          Number.isInteger(l.color) && colors[l.color] && [1, 2, 3].includes(l.width) && typeof l.dashed === 'boolean',
      )
    ) {
      const lines = trendIds.map((id) => ({ ...v.lines[ids.indexOf(id)], id }))
      return {
        ...v,
        visible: trendIds.map((id) => v.visible[ids.indexOf(id)]),
        lines: conflictingLines(lines) ? defaults.lines : lines,
      }
    }
  } catch {
    /* Storage unavailable or invalid. */
  }
  return defaults
}

export function buildPlot(definition: ChartDefinition, view: View, windows: Record<number, Samples>) {
  const { span, lines, visible, ticks, seconds, grid, fill, markers } = view
  const { axis } = definition
  const samples = windows[span]
  const times = samples?.times ?? []
  const invalid =
    !validTimes(times) ||
    lines.some(({ id }) => {
      const values = samples?.values[id]
      return (
        times.length &&
        (!Array.isArray(values) ||
          values.length !== times.length ||
          values.some((v) => v !== null && !Number.isFinite(v)))
      )
    })
  const traces: Trace[] = lines.map(({ id, color, dashed, width }) => ({
    id,
    name: definition.series.find((s) => s.id === id)!.name,
    ink: colors[color][1],
    night: colors[color][2],
    dashed,
    width,
    values: invalid || !times.length ? [] : samples.values[id],
  }))
  const shown = traces.filter((_, i) => visible[i])
  const data: PlotData = {
    times: invalid ? [] : times,
    traces: shown,
    axis,
    bounds:
      view.bounds ??
      (view.fit
        ? fitBounds(
            shown.flatMap((t) => t.values),
            axis,
          )
        : axis.domain),
    ticks,
    seconds,
    grid,
    fill,
    markers,
  }
  const [low, high] = data.bounds
  const clipped = shown.some((t) => t.values.some((v) => v !== null && (v < low || v > high)))
  const zoom = low !== axis.domain[0] || high !== axis.domain[1] ? '纵轴缩放至 ' + rangeLabel(data.bounds, axis) : ''
  return { traces, data, clipped, zoom, invalid }
}
