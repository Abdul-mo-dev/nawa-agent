// Modified for Nawa: settings no longer depend on a hosted account.
import { SettingsModal, type SettingsTarget } from '../SettingsModal'
export function ExplorerSettings({
  onClose,
  target,
  visible,
}: {
  onClose: () => void
  target: SettingsTarget
  visible: boolean
}) {
  return <SettingsModal presentation="panel" visible={visible} target={target} onClose={onClose} />
}
