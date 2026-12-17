import { useOutletContext } from 'react-router'
import type { Capability } from '../../domain/access'

type Access = (capability: Capability) => boolean
type Factory<T> = (can: Access) => T

// Factories are module functions. Only a visited route initialises its own store.
export function createScope(can: Access) {
  const stores = new Map<Factory<unknown>, unknown>()
  function get<T>(factory: Factory<T>): T {
    if (!stores.has(factory)) stores.set(factory, factory(can))
    return stores.get(factory) as T
  }
  return { get, can }
}
export function useStore<T>(factory: Factory<T>) {
  return useOutletContext<ReturnType<typeof createScope>>().get(factory)
}
