const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
export const zone = localZone || 'UTC'
function two(n: number) {
  return String(n).padStart(2, '0')
}
export function offset(ms: number) {
  const minutes = localZone ? -new Date(ms).getTimezoneOffset() : 0
  const abs = Math.abs(minutes)
  return 'UTC' + (minutes < 0 ? '-' : '+') + two(Math.floor(abs / 60)) + ':' + two(abs % 60)
}
export function zoneLabel(ms: number) {
  return zone + ' ' + offset(ms)
}
export function timeLabel(ms: number, seconds = false) {
  const date = new Date(ms)
  return (localZone ? date.toTimeString() : date.toISOString().slice(11)).slice(0, seconds ? 8 : 5)
}
export function localStamp(ms: number) {
  const date = new Date(ms)
  const day = localZone
    ? [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-')
    : date.toISOString().slice(0, 10)
  return day + ' ' + timeLabel(ms, true)
}
