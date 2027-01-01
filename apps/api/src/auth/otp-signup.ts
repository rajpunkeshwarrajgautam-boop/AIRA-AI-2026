/**
 * AIRA AI 2026 — Email OTP Verification for Sign-Up (RISK-2 Remediation)
 *
 * Three-step registration flow that eliminates account enumeration:
 *   Step 1: POST /api/auth/sign-up/otp/request → submit email, receive "verification code sent"
 *   Step 2: POST /api/auth/sign-up/otp/verify  → submit email + OTP code
 *   Step 3: On success → create account or authenticate existing user, issue BFF session
 *
 * All responses are indistinguishable for existing vs non-existing emails at every step.
 */

import { createHmac, randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import type { Request, Response } from 'express'
import { db } from '../../../../packages/db/src/index.js'
import { bffSessionStore, generateSessionId, generateCsrfToken, setBffSessionCookie, BFF_SESSION_TTL_SECONDS } from './bff-session.js'
import { sendOtpEmail } from './email-delivery.js'

// Inline copies of non-exported helpers to avoid coupling to private internals
function getAuthBaseUrl(): string {
  const configured = process.env.NEON_AUTH_BASE_URL?.trim()
  if (configured) return configured

  const isStaging =
    process.env.VERCEL_ENV === 'preview' ||
    process.env.VERCEL_GIT_COMMIT_REF === 'staging' ||
    process.env.AIRA_ENVIRONMENT === 'staging'

  const isActualProduction =
    process.env.VERCEL_ENV === 'production' ||
    process.env.VERCEL_GIT_COMMIT_REF === 'prod-release' ||
    (process.env.NODE_ENV === 'production' && !isStaging)

  if (isActualProduction) {
    throw new Error('NEON_AUTH_BASE_URL is unconfigured in production environment. Refusing to fallback to staging URL.')
  }

  throw new Error(
    'NEON_AUTH_BASE_URL must be configured for non-production environments (staging/dev). ' +
    'Do not rely on legacy fallback URLs.'
  )
}

async function fetchNeonJwtFromServer(
  _sessionToken: string,
  upstreamCookie: string | undefined,
  origin = 'http://localhost:5173'
): Promise<{ token: string; expiresAt: number }> {
  const baseUrl = getAuthBaseUrl()
  if (!upstreamCookie) {
    throw new Error('Upstream session cookie is required to obtain a JWT from Neon Auth')
  }

  const headers: Record<string, string> = {
    Cookie: upstreamCookie,
    Origin: origin
  }

  const res = await fetch(`${baseUrl}/token`, { method: 'GET', headers })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Failed to obtain JWT from Neon Auth (${res.status}): ${errText}`)
  }

  const data = await res.json()
  if (!data || typeof data.token !== 'string') {
    throw new Error('Malformed JWT response from Neon Auth')
  }

  let expiresAt = Date.now() + 10 * 60 * 1000
  try {
    const parts = data.token.split('.')
    if (parts.length === 3) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
      if (typeof payload.exp === 'number') {
        expiresAt = payload.exp * 1000
      }
    }
  } catch {
    // Default 10m
  }

  return { token: data.token, expiresAt }
}

// ── Constants ────────────────────────────────────────────────────────────────

const OTP_CODE_LENGTH = 6
const OTP_TTL_MS = 5 * 60 * 1000   // 5 minutes
const MAX_ATTEMPTS = 5

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Generate a cryptographically secure 6-digit OTP code. */
function generateOtpCode(): string {
  // randomBytes is CSPRNG — safe for security tokens (Math.random is predictable)
  const bytes = randomBytes(4) // 32 bits → enough for 10^6 range
  const num = bytes.readUInt32BE(0) % 1_000_000
  return String(num).padStart(OTP_CODE_LENGTH, '0')
}

/** HMAC-SHA256 keyed hash — prevents rainbow table and length-extension attacks. */
function hashCode(plaintext: string): string {
  const key = process.env.OTP_SECRET_KEY || ''
  if (!key) throw new Error('OTP_SECRET_KEY environment variable is required')
  return createHmac('sha256', key).update(plaintext).digest('hex')
}

function makeOtpKey(email: string): string {
  return `otp:${email.toLowerCase().trim()}`
}

/** Clean up expired OTP challenges — bounded by expires_at index. */
async function cleanupExpiredOtps(client: Knex): Promise<void> {
  await client('otp_challenges')
    .where('expires_at', '<', new Date())
    .delete()
}

// ── Store ────────────────────────────────────────────────────────────────────

export class OtpChallengeStore {
  private client: Knex

  constructor(client?: Knex) {
    this.client = client || db
  }

  /** Create a new OTP challenge for the given email. Returns the plaintext code. */
  async create(email: string): Promise<string> {
    await cleanupExpiredOtps(this.client).catch(() => {})

    const key = makeOtpKey(email)
    const code = generateOtpCode()
    const codeHash = hashCode(code)
    const expiresAt = new Date(Date.now() + OTP_TTL_MS)

    // Upsert: overwrite any existing challenge for this email
    await this.client('otp_challenges')
      .insert({ key, code_hash: codeHash, expires_at: expiresAt, attempts: 0 })
      .onConflict('key')
      .merge({ code_hash: codeHash, expires_at: expiresAt, attempts: 0 })

    // Deliver the OTP code via email — log failure but do not block OTP storage
    try {
      await sendOtpEmail(email.trim(), code)
    } catch (emailErr: unknown) {
      const msg = emailErr instanceof Error ? emailErr.message : 'unknown'
      console.error('[OtpChallengeStore] Email delivery failed for', email, ':', msg)
    }

    return code
  }

  /** Verify the OTP code for an email. Returns true if valid and not expired. */
  async verify(email: string, plaintextCode: string): Promise<boolean> {
    const key = makeOtpKey(email)

    // Atomic read-check-delete in a single transaction with FOR UPDATE lock
    // prevents concurrent requests from both reading the same OTP row (replay window).
    return await this.client.transaction(async (trx) => {
      const row = await trx('otp_challenges')
        .where({ key })
        .forUpdate()
        .first()

      if (!row) return false

      // Check expiry — delete expired rows even inside transaction
      if (new Date(row.expires_at) < new Date()) {
        await trx('otp_challenges').where({ key }).delete()
        return false
      }

      // Check attempt limit
      if (Number(row.attempts) >= MAX_ATTEMPTS) {
        await trx('otp_challenges').where({ key }).delete()
        return false
      }

      // Compare HMAC hash
      const inputHash = hashCode(plaintextCode)
      if (inputHash !== row.code_hash) {
        await trx('otp_challenges')
          .where({ key })
          .update('attempts', this.client.raw("GREATEST(attempts + 1, 0)"))
        return false
      }

      // Success: one-time use — atomically delete within same transaction
      await trx('otp_challenges').where({ key }).delete()
      return true
    })
  }
}

// ── Endpoint Handlers ────────────────────────────────────────────────────────

/**
 * Step 1: POST /api/auth/sign-up/otp/request
 * Submit an email address. A verification code is generated and stored server-side.
 * Returns identical HTTP 200 regardless of whether the email already exists.
 */
export async function handleBffSignUpOtpRequest(_req: Request, res: Response): Promise<void> {
  const { email } = _req.body || {}

  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Valid email address is required' })
    return
  }

  try {
    const store = new OtpChallengeStore()
    await store.create(email.trim())

    // Always return success — attacker cannot distinguish existing vs new email
    res.status(200).json({
      status: 'CODE_SENT',
      message: 'A verification code has been sent. Enter it to continue.'
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[OtpSignup] OTP request failed:', message)

    // Distinguish SMTP configuration errors from other failures
    if (message.includes('SMTP') || message.includes('not configured')) {
      res.status(503).json({ error: 'Email service unavailable. Please try again later.' })
    } else {
      res.status(500).json({ error: 'Failed to process verification request' })
    }
  }
}

/**
 * Step 2 + 3: POST /api/auth/sign-up/otp/verify
 * Submit email + OTP code. On valid code: create account (if new) or authenticate (if existing),
 * issue BFF session cookie, return user profile.
 */
export async function handleBffSignUpOtpVerify(req: Request, res: Response): Promise<void> {
  const { email, code } = req.body || {}

  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Valid email address is required' })
    return
  }
  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'Verification code is required' })
    return
  }

  const trimmedEmail = email.trim()

  try {
    const store = new OtpChallengeStore()

    // Verify the OTP code
    const valid = await store.verify(trimmedEmail, code)
    if (!valid) {
      res.status(400).json({ error: 'Invalid or expired verification code' })
      return
    }

    const baseUrl = getAuthBaseUrl()
    const clientOrigin = (req.headers.origin as string) || (req.headers.referer as string) || 'http://localhost:5173'

    // Neon Auth requires a non-empty password; generate a cryptographically random temp one.
    const tempPassword = randomBytes(16).toString('hex')

    // Attempt to sign up via Neon Auth (creates account if new, returns existing if already registered)
    const upstreamRes = await fetch(`${baseUrl}/sign-up/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': clientOrigin
      },
      body: JSON.stringify({
        email: trimmedEmail,
        password: tempPassword,
        name: ''
      })
    })

    if (!upstreamRes.ok) {
      // Email exists but may have been registered via a different method.
      // Try sign-in instead to authenticate the existing user.
      const signInRes = await fetch(`${baseUrl}/sign-in/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': clientOrigin
        },
        body: JSON.stringify({ email: trimmedEmail, password: tempPassword })
      })

      if (!signInRes.ok) {
        // Existing user without a Neon Auth password (e.g. OAuth-only account).
        // Cannot authenticate via password — send a magic-link fallback so the user
        // can set a password and complete sign-in in a follow-up step.
        try {
          const resetRes = await fetch(`${baseUrl}/sign-in/magic-link`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Origin': clientOrigin
            },
            body: JSON.stringify({ email: trimmedEmail })
          })

          if (resetRes.ok) {
            res.status(200).json({
              status: 'MAGIC_LINK_SENT',
              message: 'A sign-in link has been sent to your email. Use it to set a password and continue.'
            })
            return
          }
        } catch {
          // Non-blocking — fall through below
        }

        res.status(400).json({ error: 'Authentication failed. Please try again.' })
        return
      }

      // Sign-in succeeded — user exists, issue BFF session
      const upstreamCookie = signInRes.headers.get('set-cookie') || undefined
      const data = await signInRes.json()
      const sessionToken = data.token as string
      const user = data.user as { id: string; email: string; name: string }

      if (!sessionToken || !user?.id) {
        res.status(502).json({ error: 'Upstream auth response malformed' })
        return
      }

      const { token: jwt, expiresAt: jwtExpiresAt } = await fetchNeonJwtFromServer(sessionToken, upstreamCookie, clientOrigin)

      const sessionId = generateSessionId()
      const csrfToken = generateCsrfToken()
      const now = Date.now()

      const session = {
        id: sessionId,
        userId: user.id,
        email: user.email,
        name: user.name,
        sessionToken,
        upstreamCookie,
        jwt,
        jwtExpiresAt,
        csrfToken,
        createdAt: now,
        expiresAt: now + (BFF_SESSION_TTL_SECONDS * 1000),
        lastRotatedAt: now
      }

      await bffSessionStore.set(session)
      setBffSessionCookie(res, sessionId)

      res.status(200).json({
        status: 'AUTHENTICATED',
        user: { id: user.id, email: user.email, name: user.name },
        csrfToken
      })
      return
    }

    // Sign-up succeeded — new or verified existing account
    const upstreamCookie = upstreamRes.headers.get('set-cookie') || undefined
    const data = await upstreamRes.json()
    const sessionToken = data.token as string
    const user = data.user as { id: string; email: string; name: string }

    if (!sessionToken || !user?.id) {
      res.status(502).json({ error: 'Upstream auth response malformed' })
      return
    }

    const { token: jwt, expiresAt: jwtExpiresAt } = await fetchNeonJwtFromServer(sessionToken, upstreamCookie, clientOrigin)

    const sessionId = generateSessionId()
    const csrfToken = generateCsrfToken()
    const now = Date.now()

    const session = {
      id: sessionId,
      userId: user.id,
      email: user.email,
      name: user.name,
      sessionToken,
      upstreamCookie,
      jwt,
      jwtExpiresAt,
      csrfToken,
      createdAt: now,
      expiresAt: now + (BFF_SESSION_TTL_SECONDS * 1000),
      lastRotatedAt: now
    }

    await bffSessionStore.set(session)
    setBffSessionCookie(res, sessionId)

    res.status(200).json({
      status: 'AUTHENTICATED',
      user: { id: user.id, email: user.email, name: user.name },
      csrfToken
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[OtpSignup] OTP verify failed:', message)
    res.status(500).json({ error: 'Verification processing failed' })
  }
}
