// A stopped or idle-stopped relayed WSL host stays listed but is never read, so this client never
// starts it (E9): reading an idle-stopped one would have its machine wake it.
import { afterEach, expect, it, vi } from 'vitest'
import type { RelayedWslHostView } from '../../../../shared/remote-runtime/relay/relayed-wsl-host-view'
import { setRelayedWslHosts } from '../../../../shared/remote-runtime/relay/relayed-wsl-hosts'
import { useAppStore } from '@/store'
import { loadRuntimeHostCatalogs } from './host-catalog-fence'
import {
  refreshRelayedWslHosts,
  setRelayedWslHostStatusStore
} from '@/runtime/hosts/relayed-wsl-hosts/relayed-wsl-host-catalog'

const host = (distro: string, stopped = false, idle = false): RelayedWslHostView => ({
  environmentId: `relayed-wsl:win:${distro}`,
  pairedEnvironmentId: 'win',
  pairedName: 'Windows',
  label: distro,
  distro,
  relay: 'ready',
  ...(stopped ? { stopped: true as const } : {}),
  ...(idle ? { idle: true as const } : {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  setRelayedWslHosts([])
})

it('lists stopped and idle relayed hosts once their machine answers, and never reads them', async () => {
  const relayedListed = Promise.withResolvers<unknown>()
  const environmentsListed = Promise.withResolvers<void>()
  vi.stubGlobal('window', {
    api: {
      runtimeEnvironments: {
        list: async () => {
          environmentsListed.resolve()
          return [{ id: 'win' }]
        },
        listRelayedWslHosts: () => relayedListed.promise
      }
    }
  })
  const loaded: string[] = []
  let listed: readonly string[] | null = null
  const loading = loadRuntimeHostCatalogs(
    useAppStore.getState,
    'folder-workspaces',
    async (target) => void loaded.push(target.environmentId),
    () => true,
    (ids) => (listed = ids)
  )
  await environmentsListed.promise
  // The machine's own host loads without waiting for its relayed list.
  await vi.waitFor(() => expect(loaded).toEqual(['win']))
  expect(listed).toBeNull()

  relayedListed.resolve([
    {
      pairedEnvironmentId: 'win',
      hosts: [host('Ubuntu'), host('Debian', true), host('Alpine', false, true)]
    }
  ])
  await loading
  expect([...listed!].toSorted()).toEqual([
    'relayed-wsl:win:Alpine',
    'relayed-wsl:win:Debian',
    'relayed-wsl:win:Ubuntu',
    'win'
  ])
  expect(loaded).toEqual(['win', 'relayed-wsl:win:Ubuntu'])
})

it('loads only relayed hosts that answered the status read their machine never wakes them for', async () => {
  const statusReads: { selector: string; background?: boolean }[] = []
  vi.stubGlobal('window', {
    api: {
      runtimeEnvironments: {
        list: async () => [{ id: 'win' }],
        listRelayedWslHosts: async () => [
          { pairedEnvironmentId: 'win', hosts: [host('Ubuntu'), host('Kali')] }
        ],
        // Kali idle-stopped after its machine listed it: the tagged read is refused, not a wake.
        call: async (args: { selector: string; background?: boolean }) => {
          statusReads.push(args)
          return args.selector.endsWith('Kali')
            ? { id: 'status.get', ok: false, error: { code: 'remote_runtime_unavailable' } }
            : { id: 'status.get', ok: true, result: { runtimeId: 'wsl' }, _meta: {} }
        }
      }
    }
  })
  setRelayedWslHostStatusStore({
    statusIds: () => [],
    publish: () => {},
    clear: () => {},
    machineConnected: () => true
  })
  try {
    const loaded: string[] = []
    await loadRuntimeHostCatalogs(useAppStore.getState, 'repos', async (target) => {
      loaded.push(target.environmentId)
    })
    expect(loaded.toSorted()).toEqual(['relayed-wsl:win:Ubuntu', 'win'])
    expect(statusReads.every((read) => read.background === true)).toBe(true)
  } finally {
    setRelayedWslHostStatusStore(null)
    vi.stubGlobal('window', {
      api: { runtimeEnvironments: { list: async () => [], listRelayedWslHosts: async () => [] } }
    })
    // The catalog is module state: the next file must not see these hosts.
    await refreshRelayedWslHosts()
  }
})
