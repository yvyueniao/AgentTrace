// Local lists expose a stable snapshot until the next successful write or refresh.
export type SnapshotValue<T> = T extends Blob ? T : { readonly [K in keyof T]: SnapshotValue<T[K]> }
export interface LocalCollection<T> {
  readonly mode: 'local'
  getSnapshot: () => readonly SnapshotValue<T>[]
  refresh: (signal: AbortSignal) => Promise<void>
  subscribe: (notify: () => void) => () => void
  replace: (rows: readonly T[]) => void
}
// One-based pages. A server returns only the current slice and the filtered total.
export type ListQuery = Readonly<{
  keyword: string
  filter: string
  key: string
  asc: boolean
  page: number
  size: number
}>
export type QueryPage<T> = Readonly<{
  rows: readonly SnapshotValue<T>[]
  total: number
  page: number
  size: number
}>
export interface QueryRepository<T> {
  readonly mode: 'query'
  query: (params: ListQuery, signal: AbortSignal) => Promise<QueryPage<T>>
}

// Each successful read publishes all panels for one sampling instant together.
export interface MonitoringRepository<T extends { now: number }> {
  initial: () => T
  read: (signal: AbortSignal) => Promise<T>
}
