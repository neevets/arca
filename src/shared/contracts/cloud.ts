import { z } from 'zod'
import { channel } from './define'

/** The copy in the person's own Google Drive (crates/core/src/modules/cloud.rs). */
export interface CloudStatus {
  connected: boolean
  email: string | null
  lastSyncAt: string | null
  lastError: string | null
}

export interface CloudSnapshot {
  /** The encrypted backup, base64. */
  file: string
  /** Encrypts the copy: 32 random bytes, base64url. */
  key: string
  createdAt: string
}

const syncKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const refreshToken = z.string().min(1).max(2048).regex(/^\S+$/)

export const cloudContract = {
  'cloud.status': channel<CloudStatus>()(z.undefined()),
  'cloud.connect': channel<CloudStatus>()(
    z.object({
      email: z.string().trim().min(3).max(320).includes('@'),
      refreshToken,
      key: syncKey.nullable(),
    }),
  ),
  'cloud.disconnect': channel<CloudStatus>()(z.undefined()),
  'cloud.refreshToken': channel<{ refreshToken: string }>()(z.undefined()),
  'cloud.setRefreshToken': channel<void>()(z.object({ refreshToken })),
  'cloud.snapshot': channel<CloudSnapshot>()(z.undefined()),
  'cloud.recordSync': channel<CloudStatus>()(z.object({ error: z.string().max(300).nullable() })),
  'cloud.restore': channel<{ restoredAt: string }>()(
    z.object({ file: z.string().min(1), key: syncKey }),
  ),
} as const
