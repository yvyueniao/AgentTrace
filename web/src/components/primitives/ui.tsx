import './date-picker.css'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { ConfigProvider, Modal as AntModal, type ModalProps } from 'antd'

// The shared ConfigProvider owns density, theme and focus settings.
export { Button, Tooltip, Status, Card, type Tone } from './base'
export {
  Alert,
  Checkbox,
  DatePicker,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Pagination,
  Popconfirm,
  Popover,
  Radio,
  Segmented,
  Select,
  Skeleton,
  Spin,
  Steps,
  Switch,
  Tabs,
  Tag,
  Tree,
  Upload,
  message,
  notification,
  type UploadFile,
} from 'antd'

import { mask, overlayMask, useReturnFocus, type Interaction, type OverlayOptions } from '../overlays/drawer'
export { Drawer, type Interaction } from '../overlays/drawer'

export function Modal({
  fullscreenHost,
  interaction,
  ...props
}: Omit<ModalProps, OverlayOptions> & {
  fullscreenHost?: HTMLElement
  interaction: Interaction
}) {
  useReturnFocus(props.open)
  const body = useId()
  const previous = useRef(interaction)
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = interaction
    if (!props.open || from === interaction || (from !== 'confirm' && interaction !== 'confirm')) return
    // Swapping the editor and discard prompt can remove the focused DOM node.
    const dialog = document.getElementsByClassName(body)[0]?.closest('[role="dialog"]')
    const target =
      interaction === 'confirm'
        ? '.ant-modal-footer button:not(:disabled), .ant-modal-body button:not(:disabled)'
        : '.ant-modal-body input:not(:disabled), .ant-modal-body [tabindex="0"]'
    const control = dialog?.querySelector<HTMLElement>(target) ?? dialog?.querySelector<HTMLElement>('.ant-modal-close')
    control?.focus({ preventScroll: true })
  }, [props.open, interaction, body])
  return (
    <AntModal
      {...props}
      mask={overlayMask(interaction)}
      classNames={{ body }}
      styles={{ mask }}
      getContainer={fullscreenHost}
    />
  )
}
export function PopupHost({ host, children }: { host: HTMLElement | null; children: ReactNode }) {
  return <ConfigProvider getPopupContainer={host ? () => host : undefined}>{children}</ConfigProvider>
}

// The numeric step controls currently supply English labels even under zh_CN.
// Limit the fallback to these two defaults and preserve any localized labels.
export function stepLabels(field: string) {
  return (control: { nativeElement: HTMLElement } | null) => {
    const root = control?.nativeElement
    root?.querySelector('[aria-label="Increase Value"]')?.setAttribute('aria-label', '增加' + field)
    root?.querySelector('[aria-label="Decrease Value"]')?.setAttribute('aria-label', '减少' + field)
  }
}
