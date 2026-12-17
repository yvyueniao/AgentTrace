import type { ListQuery } from '../../domain/repositories'
import type { ListModel, RecordItem } from './list-model'

export const pageSizes = [20, 50, 100]
export const defaultPageSize = pageSizes[0]
export function resolvePageSize(size: unknown, fallback = defaultPageSize) {
  if (typeof size === 'number' && pageSizes.includes(size)) return size
  return pageSizes.includes(fallback) ? fallback : defaultPageSize
}

type Query = ListQuery & { preferredSize?: number }

export function queryList<T extends RecordItem>(
  rows: readonly T[],
  model: ListModel<T>,
  columns: { key: string; sortable?: boolean; compare?: (a: T, b: T) => number }[],
  query: Query,
) {
  const { filter, keyword, asc } = query
  const available = columns.filter((c) => c.sortable)
  const column =
    available.find((c) => c.key === query.key) ??
    available.find((c) => c.key === (model.defaultSort?.key ?? 'updated')) ??
    available[0]
  const key = column?.key ?? ''
  const terms = keyword.toLowerCase().trim().split(/\s+/)
  const hits = rows.filter((r) => {
    if (filter && r.status !== filter) return false
    const text = [r.name, r.id, model.search(r)].join(' ').toLowerCase()
    return terms.every((part) => text.includes(part))
  })
  if (column)
    hits.sort((a, b) => {
      const diff = column.compare ? column.compare(a, b) : compareField(a, b, key)
      // Equal values keep the most recently changed row first, then a stable ID order.
      return diff * (asc ? 1 : -1) || b.updated - a.updated || a.id.localeCompare(b.id)
    })
  const size = resolvePageSize(query.size, query.preferredSize)
  const last = Math.ceil(hits.length / size) || 1
  const page = Number.isInteger(query.page) ? Math.max(1, Math.min(query.page, last)) : 1
  return { hits, key, size, page, displayed: hits.slice((page - 1) * size, page * size) }
}

// Only same-name primitive fields have an implicit sort. Derived columns supply compare.
function compareField<T extends RecordItem>(a: T, b: T, key: string) {
  const left = a[key as keyof T]
  const right = b[key as keyof T]
  if (typeof left === 'number' && typeof right === 'number') return left - right
  if (typeof left === 'string' && typeof right === 'string') return left.localeCompare(right, 'zh-CN')
  throw new TypeError('排序列「' + key + '」需要提供 compare 函数')
}

export function nextAscending(current: string, asc: boolean, next: string, explicit?: boolean) {
  return explicit ?? (next === current ? !asc : next === 'name')
}
