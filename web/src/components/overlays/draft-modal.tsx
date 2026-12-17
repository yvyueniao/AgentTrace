import type { ReactNode } from 'react'
import { Modal } from '../primitives/ui'
import { useDraftGuard } from './use-draft-guard'

// Keep field values in the caller so resuming restores the same controlled draft.
export function DraftModal({
  open,
  title,
  dirty,
  canSave = dirty,
  onClose,
  onSave,
  children,
}: {
  open: boolean
  title: string
  dirty: boolean
  canSave?: boolean
  onClose: () => void
  onSave: () => void
  children: ReactNode
}) {
  const guard = useDraftGuard(open && dirty, onClose)
  return (
    <Modal
      open={open}
      centered
      interaction={guard.interaction}
      title={guard.confirming ? '放弃未保存的修改？' : title}
      onCancel={guard.confirming ? guard.resume : guard.cancel}
      onOk={guard.confirming ? guard.discard : () => guard.commit(onSave)}
      cancelText={guard.confirming ? '继续编辑' : '取消'}
      okText={guard.confirming ? '放弃修改' : '保存'}
      okButtonProps={{ disabled: !guard.confirming && !canSave, danger: guard.confirming }}
    >
      {guard.confirming ? <p>关闭后，本次修改将不会保存。</p> : children}
    </Modal>
  )
}
