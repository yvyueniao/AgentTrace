// DESIGN_REFERENCE §10.3. Input is expressed in percentage points, not a fraction.
export function percentValue(points: number) {
  return points.toFixed(1)
}
export function percent(points: number) {
  return percentValue(points) + '%'
}
