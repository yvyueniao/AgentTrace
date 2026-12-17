import { useCallback, useEffect, useRef, useState } from 'react'
import type { MonitoringRepository } from '../../domain/repositories'

export function useSnapshot<T extends { now: number }>(repository: MonitoringRepository<T>) {
  const [snapshot, stamp] = useState(() => repository.initial())
  const { now } = snapshot
  const [interval, setIntervalSeconds] = useState(0)
  const [failed, fail] = useState(false)
  const [stale, warn] = useState(false)
  const active = useRef<{ request: AbortController; automatic: boolean } | null>(null)
  const sample = useCallback(
    async (automatic: boolean) => {
      // Skip busy ticks. A manual refresh can still supersede a slow automatic read.
      if (automatic && active.current) return
      active.current?.request.abort()
      const request = new AbortController()
      active.current = { request, automatic }
      try {
        const next = await repository.read(request.signal)
        if (request.signal.aborted) return
        stamp(next)
        warn(false)
        fail(false)
      } catch {
        if (request.signal.aborted) return
        fail(true)
        setIntervalSeconds(0)
      } finally {
        if (active.current?.request === request) active.current = null
      }
    },
    [repository],
  )
  const refresh = useCallback(() => sample(false), [sample])
  const cancel = useCallback(() => {
    active.current?.request.abort()
    active.current = null
  }, [])
  useEffect(() => cancel, [repository, cancel])
  function schedule(value: number) {
    setIntervalSeconds(value)
    if (value) void sample(true)
    else if (active.current?.automatic) cancel()
  }
  useEffect(() => {
    if (!interval) return
    const timer = window.setInterval(() => void sample(true), interval * 1000)
    return () => window.clearInterval(timer)
  }, [interval, sample])
  useEffect(() => {
    const timer = window.setTimeout(() => warn(true), Math.max(0, now + Math.max(30, interval * 2) * 1000 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [now, interval])
  function simulate(staleSnapshot?: T) {
    cancel()
    setIntervalSeconds(0)
    if (staleSnapshot) {
      stamp(staleSnapshot)
      warn(true)
      fail(false)
    } else fail(true)
  }
  return { snapshot, now, refresh, interval, schedule, failed, stale, simulate }
}
