// Modified for Nawa: settings no longer depend on a hosted account.
import { SettingsModal, type SettingsSection } from '../SettingsModal'
export function ExplorerSettings({
  onClose,
  initialSection,
}: {
  onClose: () => void
  initialSection?: SettingsSection
}) {
  return <SettingsModal initialSection={initialSection} onClose={onClose} />
}
