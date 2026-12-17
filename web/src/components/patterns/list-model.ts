import type { ReactNode } from 'react'
import type { Tone } from '../primitives/ui'

export type RecordItem = { id: string; name: string; status: string; updated: number }
export type Column<T> = { title: string; render: (row: T) => ReactNode }
export type ListModel<T extends RecordItem> = {
  noun: string
  unit: string
  statuses: Record<string, Tone>
  detailKey?: string
  defaultSort?: { key: string; asc: boolean }
  search: (row: T) => string
  placeholder: string
}
