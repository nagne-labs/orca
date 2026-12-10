// E9: a request its client tagged a poll (a catalog load, a status sync) opens its link without
// waking a WSL host Orca stopped idle; a person's own request through the same relay still may.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MobileDesktopRelay } from './mobile-desktop-relay'
import type { MobileDesktopRelayHosts } from './mobile-desktop-relay-hosts'
import type { RelayedPhone } from './mobile-desktop-relay-link'
import { RelayedPhoneServers } from './relayed-phone-servers'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function relayWithResolve() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-relay-background-open-'))
  dirs.push(dir)
  // No host: only how the link asked to prepare it matters here.
  const resolve = vi.fn<MobileDesktopRelayHosts['resolve']>(async () => null)
  const hosts: MobileDesktopRelayHosts = {
    list: () => ({
      environments: [],
      statusByEnvironmentId: new Map(),
      sshTargetLabels: new Map(),
      sshConnectionStates: new Map()
    }),
    resolve,
    call: async () => ({ id: 'x', ok: true, result: {}, _meta: { runtimeId: 'rt-1' } }),
    hostsBrowserPage: () => false,
    onEnvironmentRetired: () => () => {},
    onStatusChanged: () => () => {},
    watchChanges: () => ({ close: () => {}, current: () => true })
  }
  const relay = new MobileDesktopRelay({
    hosts,
    listPhones: () => [],
    relayedPhoneServers: new RelayedPhoneServers(dir),
    allocateStreamId: () => 1,
    nativeChatDefault: () => false,
    sourceControlAiSettings: () => ({ sourceControlAi: undefined }),
    phoneConnectionMode: () => 'automatic'
  })
  const replies: string[] = []
  const client: RelayedPhone = {
    delegatedScope: 'runtime',
    connectionId: 'mac-1',
    deviceId: 'mac',
    deviceToken: 'd'.repeat(48),
    clientCapabilities: () => [],
    reply: (frame) => void replies.push(frame),
    sendBinary: () => true
  }
  return { relay, resolve, client, replies }
}

describe('a relayed request opening a link to a WSL host', () => {
  it('asks the host prepared without a wake when its client tagged it a poll', async () => {
    const { relay, resolve, client, replies } = relayWithResolve()
    const request = { id: 'r1', method: 'repo.list', idlePassive: true }
    await relay.forward(client, 'wsl-1', request, JSON.stringify(request))
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(resolve).toHaveBeenCalledWith('wsl-1', 'repo.list', expect.any(AbortSignal), true)
    relay.dispose()
  })

  it('leaves a person’s untagged request free to wake it', async () => {
    const { relay, resolve, client, replies } = relayWithResolve()
    const request = { id: 'r1', method: 'worktree.activate' }
    await relay.forward(client, 'wsl-1', request, JSON.stringify(request))
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(resolve).toHaveBeenCalledWith(
      'wsl-1',
      'worktree.activate',
      expect.any(AbortSignal),
      false
    )
    relay.dispose()
  })
})
