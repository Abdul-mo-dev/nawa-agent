import type { ConnectionService } from '../../shared/connections-api'
import type { ConnectionBinary, ConnectionOperation, ConnectionTransport } from './types'
import { executeGmail, executeGoogleDrive } from './google'
import { executeOneDrive, executeOutlook, executeTeams } from './microsoft'
import { checkSignal, unsupported } from './provider-utils'

export { PROVIDER_LIMITS } from './provider-utils'

/** Fixed provider operations only. Adapters never receive credentials or caller URLs. */
export async function executeConnectionOperation(
  service: ConnectionService,
  operation: ConnectionOperation,
  args: Record<string, unknown>,
  transport: ConnectionTransport,
  signal: AbortSignal,
): Promise<unknown | ConnectionBinary> {
  checkSignal(signal)
  switch (service) {
    case 'gmail':
      return executeGmail(operation, args, transport, signal)
    case 'google-drive':
      return executeGoogleDrive(operation, args, transport, signal)
    case 'outlook':
      return executeOutlook(operation, args, transport, signal)
    case 'onedrive':
      return executeOneDrive(operation, args, transport, signal)
    case 'teams':
      return executeTeams(operation, args, transport, signal)
    default:
      return unsupported('This connected service is not supported.')
  }
}
