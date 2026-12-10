// A relayed WSL host reads "<distro> on <machine>" wherever hosts are labelled; a too-old one is never read.
import { afterEach, expect, it } from 'vitest'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { ExecutionHostHealth } from '../../../../../shared/execution-host/execution-host-health'
import type { ExecutionHostRegistryEntry } from '../../../../../shared/execution-host/execution-host-registry-entry'
import type { RelayedWslHostView } from '../../../../../shared/remote-runtime/relay/relayed-wsl-host-view'
import {
  annotateRelayedWslHosts,
  setRelayedWslHosts
} from '../../../../../shared/remote-runtime/relay/relayed-wsl-hosts'
import { useAppStore } from '@/store'
import { selectExecutionHostDisplayLabel } from '../display/execution-host-display-label'
import { loadableRelayedWslHostIds } from './relayed-wsl-host-catalog'

afterEach(() => setRelayedWslHosts([]))

const view = (distro: string, needsUpdate = false): RelayedWslHostView => ({
  environmentId: `relayed-wsl:win:${distro}`,
  pairedEnvironmentId: 'win',
  pairedName: 'Windows',
  label: distro,
  distro,
  relay: 'ready',
  ...(needsUpdate ? { needsUpdate: true as const } : {})
})
const views = [view('Ubuntu'), view('Debian', true)]

it('names a relayed WSL host after its distro and machine, as every host label reads it', () => {
  setRelayedWslHosts(views)
  useAppStore.setState({
    runtimeEnvironments: [
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the label reads only id and name.
      { id: 'win', name: 'Desk PC' } as never
    ]
  })
  const label = selectExecutionHostDisplayLabel(
    useAppStore.getState(),
    toRuntimeExecutionHostId(views[0]!.environmentId)
  )
  expect(label).toBe('Ubuntu on Desk PC')
})

it('never reads a WSL host too old for relayed clients', () => {
  expect(loadableRelayedWslHostIds(views)).toEqual([views[0]!.environmentId])
})

it('shows a host its machine stopped idle as asleep, not disconnected or failing', () => {
  const hostId = toRuntimeExecutionHostId(views[0]!.environmentId)
  const annotated = (idle: boolean, machine: 'available' | 'disconnected') => {
    setRelayedWslHosts([{ ...views[0]!, ...(idle ? { idle: true as const } : {}) }])
    const entry = (id: string, health: ExecutionHostHealth): ExecutionHostRegistryEntry => ({
      id: toRuntimeExecutionHostId(id),
      kind: 'runtime',
      label: id,
      detail: '',
      health
    })
    const hosts = new Map([
      [toRuntimeExecutionHostId('win'), entry('win', machine)],
      [hostId, entry(views[0]!.environmentId, 'connecting')]
    ])
    annotateRelayedWslHosts(hosts)
    return hosts.get(hostId)?.health
  }
  expect(annotated(true, 'available')).toBe('suspended')
  expect(annotated(false, 'available')).toBe('available')
  // Its machine being down outranks the host's own sleep.
  expect(annotated(true, 'disconnected')).toBe('disconnected')
})
