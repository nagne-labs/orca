// Throwaway spike: does the installed browser DECRYPT app-bound (v20) cookies when launched headless
// on a COPY of the profile (a non-default --user-data-dir)? That is the make-or-break for approach A.
// Seeds a real v20 cookie on the DEFAULT profile (where app-bound encryption is active), copies the
// profile, relaunches on the copy, and reads the cookie back. argv: <exe> <label> <defaultUserDataDir>
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const CDP = require('chrome-remote-interface')
const { DatabaseSync } = require('node:sqlite')

const exe = process.argv[2]
const label = process.argv[3]
const defaultUserData = process.argv[4]
const exeName = label === 'edge' ? 'msedge.exe' : 'chrome.exe'
const COOKIE_VALUE = 'logged-in-v20-42'

function killAll() {
  spawnSync('taskkill', ['/IM', exeName, '/F', '/T'], { stdio: 'ignore' })
}

function cookiesPath(userDataDir) {
  const network = join(userDataDir, 'Default', 'Network', 'Cookies')
  return existsSync(network) ? network : join(userDataDir, 'Default', 'Cookies')
}

function readVersion(dbPath) {
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const row = db.prepare('SELECT encrypted_value FROM cookies WHERE name = ?').get('spike_sess')
    db.close()
    const enc = row?.encrypted_value
    if (enc && enc.length >= 3) {
      return { v: Buffer.from(enc.subarray(0, 3)).toString('latin1'), len: enc.length }
    }
    return { v: 'absent', len: 0 }
  } catch (error) {
    return { v: `read-error:${String(error).slice(0, 80)}`, len: 0 }
  }
}

async function connect(userDataDir, port, timeoutMs = 25000) {
  const portFile = join(userDataDir, 'DevToolsActivePort')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const chosen = Number(readFileSync(portFile, 'utf8').split('\n')[0])
      if (chosen > 0) return await CDP({ port: chosen })
    } catch {}
    await sleep(250)
  }
  return await CDP({ port })
}

async function main() {
  if (!existsSync(exe)) {
    console.log(`RESULT ${label}: SKIP (browser not found at ${exe})`)
    return
  }
  killAll()
  await sleep(1500)

  // 1) Seed a persistent cookie on the DEFAULT profile (app-bound encryption is active there).
  const server = http.createServer((req, res) => {
    res.setHeader('Set-Cookie', `spike_sess=${COOKIE_VALUE}; Max-Age=31536000; Path=/`)
    res.end('<html>seeded</html>')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const seed = spawn(
    exe,
    ['--headless=new', '--no-first-run', '--no-default-browser-check', `http://127.0.0.1:${port}/`],
    { stdio: 'ignore' }
  )
  // Chromium's cookie store commits persistent writes on a ~30s timer; wait past it, then stop.
  await sleep(45000)
  killAll()
  await sleep(4000)
  server.close()
  seed.kill()

  const srcVer = readVersion(cookiesPath(defaultUserData))
  console.log(`[${label}] default-profile on-disk version: ${srcVer.v} (${srcVer.len} bytes)`)

  // 2) Copy the minimal profile (Local State holds the app-bound key; Network/Cookies holds the row).
  const tCopy = Date.now()
  const tempUD = mkdtempSync(join(tmpdir(), `v20-${label}-`))
  cpSync(join(defaultUserData, 'Local State'), join(tempUD, 'Local State'))
  const srcCookies = cookiesPath(defaultUserData)
  const dstCookies = join(tempUD, 'Default', 'Network', 'Cookies')
  mkdirSync(dirname(dstCookies), { recursive: true })
  cpSync(srcCookies, dstCookies)
  for (const suffix of ['-wal', '-journal']) {
    if (existsSync(srcCookies + suffix)) cpSync(srcCookies + suffix, dstCookies + suffix)
  }
  const copyMs = Date.now() - tCopy
  const copyVer = readVersion(dstCookies)
  console.log(`[${label}] copied-profile on-disk version: ${copyVer.v}`)

  // 3) Launch headless on the COPY and read the cookie back via CDP (does it decrypt the v20 row?).
  const tRead = Date.now()
  const reader = spawn(
    exe,
    [
      `--user-data-dir=${tempUD}`,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=9555',
      '--disable-sync'
    ],
    { stdio: 'ignore' }
  )
  let found
  try {
    const c = await connect(tempUD, 9555)
    await c.Network.enable()
    const { cookies } = await c.Storage.getCookies()
    found = cookies.find((cookie) => cookie.name === 'spike_sess')
    await c.close()
  } finally {
    reader.kill()
    killAll()
  }
  const readMs = Date.now() - tRead
  const decrypted = found?.value === COOKIE_VALUE
  console.log(`[${label}] read back from copy: value="${found?.value ?? ''}" ok=${decrypted}`)
  console.log(`[${label}] timing: copy=${copyMs}ms relaunch+read=${readMs}ms`)

  const verdict =
    srcVer.v === 'v20' && decrypted
      ? 'PASS-v20-decrypts-on-copy'
      : srcVer.v !== 'v20'
        ? `INCONCLUSIVE-src-was-${srcVer.v}`
        : 'FAIL-v20-not-decrypted-on-copy'
  console.log(`\nRESULT ${label}: ${verdict} (src=${srcVer.v} copy=${copyVer.v} decrypted=${decrypted})`)
}

main().catch((error) => {
  console.log(`RESULT ${label}: ERROR ${String(error).slice(0, 300)}`)
  try { killAll() } catch {}
})
