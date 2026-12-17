import { createContext, useContext, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export const ActionHost = createContext<HTMLElement | null>(null)
export const ContentHost = createContext<RefObject<HTMLElement | null> | null>(null)
export function PageActions({ children }: { children: ReactNode }) {
  const target = useContext(ActionHost)
  return target ? createPortal(children, target) : null
}
