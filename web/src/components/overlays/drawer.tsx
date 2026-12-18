import { useLayoutEffect } from 'react'
import { Drawer as AntDrawer, type DrawerProps } from 'antd'

export type OverlayOptions =
  'styles' | 'style' | 'rootStyle' | 'classNames' | 'getContainer' | 'maskStyle' | 'bodyStyle' | 'mask' | 'maskClosable'
export type Interaction = 'view' | 'edit' | 'dirty' | 'confirm' | 'busy'
// Dirty editors route a mask click through the same draft guard as Escape.
export function overlayMask(interaction: Interaction) {
  return { closable: interaction === 'view' || interaction === 'dirty' }
}
export const mask = { backgroundColor: 'var(--color-mask)' }
const navigation = { mask, header: { background: 'var(--sidebar-bg)' }, body: { padding: 0 } }
// 详情巡检：沿用统一的抽屉内边距与标题栏，只在语义上区分于导航抽屉。
const inspect = { mask }

// A conditional editor can unmount before the library's closing animation runs.
// Only restore an orphaned focus, never steal it from a new route or another dialog.
export function useReturnFocus(open?: boolean) {
  useLayoutEffect(() => {
    const trigger = document.activeElement
    if (!open || !(trigger instanceof HTMLElement) || trigger === document.body) return
    return () =>
      queueMicrotask(() => {
        if (document.activeElement === document.body && trigger.isConnected) trigger.focus({ preventScroll: true })
      })
  }, [open])
}

export type DrawerPreset = 'navigation' | 'inspect'
export function Drawer({
  preset,
  interaction = 'view',
  ...props
}: Omit<DrawerProps, OverlayOptions> & {
  preset?: DrawerPreset
  interaction?: Interaction
}) {
  useReturnFocus(props.open)
  return (
    <AntDrawer
      {...props}
      mask={overlayMask(interaction)}
      styles={preset === 'navigation' ? navigation : preset === 'inspect' ? inspect : { mask }}
    />
  )
}
