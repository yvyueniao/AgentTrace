import type { LocalCollection, SnapshotValue } from '../domain/repositories'

// Snapshots own their data. Dates are stored as strings, file contents as immutable blobs.
function snapshotOf<T>(rows: readonly T[]): readonly SnapshotValue<T>[] {
  function freeze(value: unknown) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
    if (!Array.isArray(value) && !(value instanceof Blob) && Object.getPrototypeOf(value) !== Object.prototype)
      throw new TypeError('模拟记录只支持普通对象、数组、Blob 和基础值')
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  const copy = structuredClone(rows)
  freeze(copy)
  return copy as readonly SnapshotValue<T>[]
}

export function createCollection<T>(initial: readonly T[], allowWrite: boolean): LocalCollection<T> {
  let snapshot = snapshotOf(initial)
  const listeners = new Set<() => void>()
  function publish(next: readonly SnapshotValue<T>[]) {
    snapshot = next
    listeners.forEach((notify) => notify())
  }
  return {
    mode: 'local',
    getSnapshot: () => snapshot,
    // No simulated latency: a refresh only republishes the current snapshot.
    async refresh(signal) {
      signal.throwIfAborted()
      publish(Object.freeze([...snapshot]))
    },
    subscribe(notify) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    replace(next) {
      if (!allowWrite) throw new Error('当前模拟身份不能修改数据')
      publish(snapshotOf(next))
    },
  }
}
