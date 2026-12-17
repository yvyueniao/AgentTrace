import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import type { LocalCollection } from '../../domain/repositories'

// Discard transient dialogs on a committed navigation. A blocked navigation
// keeps the same location, so resuming a dirty form preserves its draft.
export function useRouteOverlay<T>(initial: T) {
  const { key } = useLocation()
  const [owner, bind] = useState(key)
  const [value, set] = useState(initial)
  if (owner !== key) {
    bind(key)
    set(initial)
  }
  return [value, set] as const
}

export function batchNotice(total: number, changed: number, unit: string, summary: string) {
  if (!changed) return '已选 ' + total + ' ' + unit + '无需修改'
  const skipped = total - changed
  return summary + (skipped ? '，另有 ' + skipped + ' ' + unit + '无需修改' : '')
}

export function useSelection<T extends { id: string }>(rows: readonly T[]) {
  const [selected, mark] = useState<string[]>([])
  const chosen = rows.filter((row) => selected.includes(row.id))
  function toggle(ids: string[], checked: boolean) {
    mark((old) => (checked ? [...new Set([...old, ...ids])] : old.filter((id) => !ids.includes(id))))
  }
  function complete(affected: Set<string> | null) {
    mark((old) => (affected ? old.filter((id) => !affected.has(id)) : []))
  }
  return { selected, chosen, toggle, mark, complete }
}

type Reload = LocalCollection<unknown>['refresh']
export function useListRefresh(reload: Reload) {
  const active = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState<'idle' | 'loading' | 'failed' | 'cancelled'>('idle')
  const [lastSuccess, setLastSuccess] = useState<number>()
  useEffect(() => () => active.current?.abort(), [])

  function stop(next: 'idle' | 'cancelled') {
    active.current?.abort()
    active.current = null
    setPhase(next)
  }
  async function start(read: Reload = reload) {
    if (active.current) return
    const request = new AbortController()
    active.current = request
    setPhase('loading')
    try {
      await read(request.signal)
      if (request.signal.aborted) return
      setLastSuccess(Date.now())
      setPhase('idle')
    } catch {
      if (!request.signal.aborted) setPhase('failed')
    } finally {
      if (active.current === request) active.current = null
    }
  }
  return {
    phase,
    refreshing: phase === 'loading',
    lastSuccess,
    start,
    cancel: () => stop('cancelled'),
    reset: () => stop('idle'),
  }
}
export type ListRefresh = ReturnType<typeof useListRefresh>
