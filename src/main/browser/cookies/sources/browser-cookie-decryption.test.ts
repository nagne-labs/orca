import { createCipheriv, createHash, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import { decryptCookieValueRaw } from './browser-cookie-decryption'

const HOST = '.example.test'
const hostHash = createHash('sha256').update(HOST).digest()
const linuxKey = (password: string) => pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1')

function encryptCbc(version: string, key: Buffer, plaintext: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
  return Buffer.concat([Buffer.from(version), cipher.update(plaintext), cipher.final()])
}

it('decrypts Linux v12 values with the desktop portal secret', () => {
  const portalSecret = randomBytes(64)
  const key = Buffer.from(
    hkdfSync('sha256', portalSecret, 'fdo_portal_secret_salt', 'HKDF-SHA-256 AES-256-GCM', 32)
  )
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([
    cipher.update(Buffer.concat([hostHash, Buffer.from('v12-value')])),
    cipher.final()
  ])
  const encrypted = Buffer.concat([Buffer.from('v12'), nonce, body, cipher.getAuthTag()])

  const wrongKey = Buffer.alloc(32, 1)
  const result = decryptCookieValueRaw(
    encrypted,
    { mode: 'aes-128-cbc', keysByVersion: {}, portalKeys: [wrongKey, key] },
    HOST
  )
  expect(result?.toString()).toBe('v12-value')
})

it('accepts the empty-password key only when the host hash proves it', () => {
  const keys = {
    mode: 'aes-128-cbc' as const,
    keysByVersion: { v11: linuxKey('keyring-password') },
    hostVerifiedKeysByVersion: { v11: linuxKey('') }
  }
  const emptyKeyRow = encryptCbc('v11', linuxKey(''), Buffer.concat([hostHash, Buffer.from('ok')]))
  expect(decryptCookieValueRaw(emptyKeyRow, keys, HOST)?.toString()).toBe('ok')

  // CBC can't reject a wrong key, so an empty-key row without the host hash stays unread.
  const unverifiable = encryptCbc('v11', linuxKey(''), Buffer.from('no host hash here'))
  expect(decryptCookieValueRaw(unverifiable, { ...keys, keysByVersion: {} }, HOST)).toBeNull()
})
