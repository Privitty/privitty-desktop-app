import { runtime } from '@deltachat-desktop/runtime-interface'
import { getLogger } from '../../../shared/logger'
import { BackendRemote } from '../backend-com'

const log = getLogger('renderer/privitty/watchtowerStatus')

export type WatchtowerStatus = Record<string, unknown> & {
  status?: string
  reason?: string
}

// The pinned @privitty/jsonrpc-client has no generated privittyWt* methods.
export async function getWatchtowerStatus(
  accountId: number
): Promise<WatchtowerStatus> {
  const wrapping = await runtime
    .getExistingWatchtowerWrappingKey()
    .catch(() => null)
  const raw = await BackendRemote.transport.request('privitty_wt_status', [
    accountId,
    wrapping,
  ])
  return (
    typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})
  ) as WatchtowerStatus
}

const MIN_INTERVAL_MS = 15 * 60 * 1000
const lastRefresh = new Map<number, number>()

/** Refresh every account. Skip an account called in the last 15 minutes. */
export async function refreshWatchtowerAccounts(): Promise<void> {
  try {
    const accountIds = await BackendRemote.rpc.getAllAccountIds()
    const now = Date.now()
    for (const accountId of accountIds) {
      const previous = lastRefresh.get(accountId) ?? 0
      if (now - previous < MIN_INTERVAL_MS) continue
      lastRefresh.set(accountId, now)
      try {
        await getWatchtowerStatus(accountId)
      } catch (error) {
        log.error(
          'privitty_wt_status failed',
          error instanceof Error ? error.message : 'unknown error'
        )
      }
    }
  } catch (error) {
    log.error(
      'Watchtower status refresh failed',
      error instanceof Error ? error.message : 'unknown error'
    )
  }
}
