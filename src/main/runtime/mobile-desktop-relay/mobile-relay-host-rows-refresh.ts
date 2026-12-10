import type { MobileDesktopRelayListing } from './mobile-desktop-relay-hosts'
import type { ServerRowsMode, ServerWorktreeRows } from './mobile-relay-host-catalog'
import type { DescribedRelayHost } from './mobile-relay-host-descriptions'
import type { RelayHostRowsAnnouncer } from './mobile-relay-host-rows-announcer'
import { withinFetchBound } from './mobile-relay-server-project-catalogs'
import { SERVER_FETCH_TIMEOUT_MS } from './server-worktree-fetch'

/**
 * Refreshes a server's rows for a phone's read. While a read waits out its floor or is refused,
 * the rows held answer at once; the read still runs after the floor.
 */
export async function refreshRelayedRows(
  { serverRows }: { serverRows: ServerWorktreeRows },
  announcer: RelayHostRowsAnnouncer | null,
  host: DescribedRelayHost,
  mode: ServerRowsMode
): Promise<MobileDesktopRelayListing | void> {
  const deferred = serverRows.readDeferred?.(host.environmentId) === true
  const refreshing = serverRows.refresh(host.environmentId, host, mode)
  if (deferred) {
    void refreshing.catch(() => undefined)
    return
  }
  const refreshedListing = await withinFetchBound(refreshing, SERVER_FETCH_TIMEOUT_MS)
  announcer?.refreshed(host.environmentId)
  return refreshedListing
}
