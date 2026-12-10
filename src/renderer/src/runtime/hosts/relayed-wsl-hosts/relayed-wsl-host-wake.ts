// A paired machine's WSL host its machine stopped idle: listed asleep, keeping its last workspaces.
// Only a person wakes it (E9): opening one of its workspaces, or Wake here.
import { useCallback, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  relayedWslHostOf,
  subscribeRelayedWslHosts
} from '../../../../../shared/remote-runtime/relay/relayed-wsl-hosts'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { refreshRelayedWslHosts } from './relayed-wsl-host-catalog'

// Booting a distro its machine shut down can take a while; the machine bounds its own wait.
const WAKE_TIMEOUT_MS = 60_000

function asleepMachineOf(hostId: string | null | undefined): string | null {
  const view = relayedWslHostOf(hostId)
  return view?.idle ? view.pairedName : null
}

function asleepOn(machine: string, t: Translate): string {
  return t('hosts.relayedWsl.asleepOn', 'Asleep on {{machine}}', { machine })
}

/** "Asleep on <machine>" for a relayed WSL host its machine stopped idle; null for any other host. */
export function relayedWslHostAsleepLabel(
  hostId: string | null | undefined,
  t: Translate = translate
): string | null {
  const machine = asleepMachineOf(hostId)
  return machine === null ? null : asleepOn(machine, t)
}

/** The asleep label for a host's workspace rows. Its snapshot is the machine's name, so a card
 *  re-renders only when its own host falls asleep or wakes, not on every list read. */
export function useRelayedWslHostAsleepLabel(hostId: string | null | undefined): string | null {
  const t = useTranslate()
  const getMachine = useCallback(() => asleepMachineOf(hostId), [hostId])
  const machine = useSyncExternalStore(subscribeRelayedWslHosts, getMachine, getMachine)
  return machine === null ? null : asleepOn(machine, t)
}

/** The distro of a relayed WSL host its machine stopped idle; null for any other host. */
export function relayedWslHostAsleepDistro(hostId: string | null | undefined): string | null {
  const view = relayedWslHostOf(hostId)
  return view?.idle ? view.distro : null
}

/** Every host's catalogs, as a window load reads them: after a wake, the woken host's too. */
export async function reloadAllHostCatalogs(): Promise<void> {
  // Why lazy: the store's catalog loads import this module's catalog through their fences.
  const { useAppStore } = await import('@/store/index')
  const store = useAppStore.getState()
  await Promise.allSettled([
    store.fetchReposForAllHosts(),
    store.fetchProjectGroupsForAllHosts(),
    store.fetchFolderWorkspacesForAllHosts()
  ])
}

const waking = new Map<string, Promise<boolean>>()

/**
 * The user's Wake (or explicit refresh) of an asleep relayed WSL host. Its one call is untagged
 * and not a status read, so its machine treats it as a person's call and wakes the host; the
 * compatibility probe is skipped, since that status read only rarely may wake it. Then the host is
 * listed again and every catalog reloads. Repeated clicks share one wake.
 */
export function wakeRelayedWslHost(
  environmentId: string,
  reloadCatalogs: () => Promise<unknown>
): Promise<boolean> {
  const pending = waking.get(environmentId)
  if (pending) {
    return pending
  }
  const wake = (async () => {
    try {
      await callRuntimeRpc({ kind: 'environment', environmentId }, 'repo.list', undefined, {
        timeoutMs: WAKE_TIMEOUT_MS,
        skipCompatibilityCheck: true,
        wake: true
      })
      return true
    } catch (error) {
      const view = relayedWslHostOf(toRuntimeExecutionHostId(environmentId))
      toast.error(
        translate('hosts.relayedWsl.wakeFailed', 'Couldn’t wake {{distro}}', {
          distro: view?.distro ?? environmentId
        }),
        { description: error instanceof Error ? error.message : undefined }
      )
      return false
    } finally {
      // Even a wake that timed out may have finished on its machine: read where it stands.
      await refreshRelayedWslHosts()
      await reloadCatalogs()
    }
  })().finally(() => waking.delete(environmentId))
  waking.set(environmentId, wake)
  return wake
}
