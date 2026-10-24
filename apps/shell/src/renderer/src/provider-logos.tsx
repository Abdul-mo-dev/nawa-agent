// Modified for Nawa: product branding and upgrade compatibility.
import { ProviderLogo as SharedProviderLogo } from '@nawa/ui'

export function ProviderLogo({ id }: { id: string }) {
  return <SharedProviderLogo id={id} className="set-provider-logo" />
}
