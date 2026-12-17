// One chart has one axis. Use a second panel for incompatible units.
export type Bounds = [number, number]
export type Axis = {
  name: string
  unit: string
  precision: number
  domain: Bounds
  limits?: Bounds
  defaultLabel?: string
}
export type SeriesDefinition = { id: string; name: string; color: number; dashed?: boolean }
export type ChartDefinition = {
  title: string
  filename: string
  source: string
  periods: number[]
  initialSpan: number
  axis: Axis
  series: SeriesDefinition[]
  legacyOrder?: string[]
}
export type Samples = {
  times: number[]
  values: Record<string, (number | null)[]>
}

export function validBounds(bounds: Bounds, axis: Axis) {
  return (
    Array.isArray(bounds) &&
    bounds.length === 2 &&
    bounds.every(Number.isFinite) &&
    bounds[0] < bounds[1] &&
    Number.isFinite(bounds[1] - bounds[0]) &&
    (!axis.limits || (bounds[0] >= axis.limits[0] && bounds[1] <= axis.limits[1]))
  )
}

export function validTimes(times: number[]) {
  return times.every(
    (t, i) => Number.isSafeInteger(t) && Number.isFinite(new Date(t).getTime()) && (!i || t > times[i - 1]),
  )
}

export function point(value: number | null | undefined, axis: Axis) {
  return value == null || !Number.isFinite(value) ? '缺失' : value.toFixed(axis.precision) + axis.unit
}

export function rangeLabel(bounds: Bounds, axis: Axis) {
  return bounds.join('–') + axis.unit
}

export function extent(values: (number | null)[]): Bounds | null {
  let min = Infinity,
    max = -Infinity
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue
    min = Math.min(min, v)
    max = Math.max(max, v)
  }
  return min <= max ? [min, max] : null
}

export function fitBounds(values: (number | null)[], axis: Axis): Bounds {
  const range = extent(values)
  if (!range) return axis.domain
  const [min, max] = range
  const resolution = 10 ** -axis.precision
  const margin = Math.max(resolution, (max - min || Math.abs(max)) * 0.08)
  const step = Math.max(resolution, 10 ** Math.floor(Math.log10(margin)))
  const round = (v: number) => +v.toFixed(axis.precision)
  const bounds: Bounds = [
    Math.max(axis.limits?.[0] ?? -Infinity, round(Math.floor((min - margin) / step) * step)),
    Math.min(axis.limits?.[1] ?? Infinity, round(Math.ceil((max + margin) / step) * step)),
  ]
  return validBounds(bounds, axis) ? bounds : axis.domain
}
