// Modified for Nawa: settings no longer depend on a hosted account.
import { SettingsModal, type SettingsTarget } from '../SettingsModal'
import type { Ref } from 'react'
export function ExplorerSettings({
  onClose,
  target,
  visible,
  closeRequestRef,
}: {
  onClose: () => void
  target: SettingsTarget
  visible: boolean
  closeRequestRef?: Ref<() => void>
}) {
  return (
    <SettingsModal
      presentation="panel"
      visible={visible}
      target={target}
      onClose={onClose}
      closeRequestRef={closeRequestRef}
    />
  )
}
