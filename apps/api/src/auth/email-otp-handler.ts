/**
 * AIRA AI 2026 — Native Neon Auth Email OTP Handler (BFF Bridge)
 *
 * Bridges Neon Auth's native /sign-in/email-otp endpoint to BFF session management.
 * Eliminates custom OTP challenge store, HMAC hashing, and manual email delivery.
 * All OTP generation, storage, replay protection, and email delivery handled by Neon Auth.
 */

import type { Request, Response } from 'express'
import {
  bffSessionStore,
  generateSessionId,
  generateCsrfToken,
  BFF_SESSION_TTL_SECONDS
} from './bff-session.js'

// ── Helpers ────────────────────────────────────────────────────────────────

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

/** Exchange an upstream Neon Auth session token for a first-party BFF cookie. */
async function issueBffSessionFromUpstream(
  baseUrl: string,
  clientOrigin: string,
  sessionToken: string,
  upstreamCookie: string | undefined
): Promise<{ user: { id: string; email: string; name: string }; csrfToken: string }> {
  // Obtain JWT from Neon Auth server using the upstream session cookie
  const jwtRes = await fetch(`${baseUrl}/token`, {
    method: 'GET',
    headers: {
      Cookie: upstreamCookie || '',
      Origin: clientOrigin
    }
  })

  if (!jwtRes.ok) {
    throw new Error(`Failed to obtain JWT from Neon Auth (${jwtRes.status})`)
  }

  const jwtData = await jwtRes.json()
  if (!jwtData?.token || typeof jwtData.token !== 'string') {
    throw new Error('Malformed JWT response from Neon Auth')
  }

  let expiresAt = Date.now() + 10 * 60 * 1000
  try {
    const parts = jwtData.token.split('.')
    if (parts.length === 3) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
      if (typeof payload.exp === 'number') expiresAt = payload.exp * 1000
    }
  } catch { /* Default 10m */ }

  // Exchange upstream session for first-party BFF cookie via Neon Auth's /token endpoint
  const exchangeRes = await fetch(`${baseUrl}/token`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      Origin: clientOrigin
    }
  })

  if (!exchangeRes.ok) {
    throw new Error(`BFF OAuth exchange failed (${exchangeRes.status})`)
  }

  const exchangeData = await exchangeRes.json()
  if (exchangeData?.status !== 'AUTHENTICATED' || !exchangeData?.user?.id) {
    throw new Error('Upstream auth response malformed')
  }

  const sessionId = generateSessionId()
  const csrfToken = generateCsrfToken()
  const now = Date.now()

  const session = {
    id: sessionId,
    userId: exchangeData.user.id,
    email: exchangeData.user.email,
    name: exchangeData.user.name,
    sessionToken,
    upstreamCookie,
    jwt: jwtData.token,
    jwtExpiresAt: expiresAt,
    csrfToken,
    createdAt: now,
    expiresAt: now + (BFF_SESSION_TTL_SECONDS * 1000),
    lastRotatedAt: now
  }

  await bffSessionStore.set(session)

  return { user: exchangeData.user, csrfToken }
}

// ── Endpoint Handlers ────────────────────────────────────────────────────────

/**
 * POST /api/auth/email-otp/sign-in
 * Submit email + OTP code to Neon Auth's native sign-in endpoint.
 * On success: issue BFF session cookie and return user profile.
 */
export async function handleEmailOtpSignIn(req: Request, res: Response): Promise<void> {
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
  const clientOrigin = (req.headers.origin as string) || (req.headers.referer as string) || 'http://localhost:5173'
  const baseUrl = getAuthBaseUrl()

  try {
    // Call Neon Auth native /sign-in/email-otp endpoint
    const upstreamRes = await fetch(`${baseUrl}/sign-in/email-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: clientOrigin
      },
      body: JSON.stringify({ email: trimmedEmail, code })
    })

    if (!upstreamRes.ok) {
      // Return indistinguishable error — attacker cannot distinguish invalid OTP from other failures
      res.status(400).json({ error: 'Invalid verification code' })
      return
    }

    const data = await upstreamRes.json()
    const sessionToken = data?.token as string
    const user = data?.user as { id: string; email: string; name: string }
    const upstreamCookie = upstreamRes.headers.get('set-cookie') || undefined

    if (!sessionToken || !user?.id) {
      res.status(502).json({ error: 'Upstream auth response malformed' })
      return
    }

    // Issue BFF session from upstream Neon Auth session
    const { user: profile, csrfToken } = await issueBffSessionFromUpstream(
      baseUrl,
      clientOrigin,
      sessionToken,
      upstreamCookie
    )

    res.status(200).json({
      status: 'AUTHENTICATED',
      user: { id: profile.id, email: profile.email, name: profile.name },
      csrfToken
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[EmailOtpHandler] OTP sign-in failed:', message)
    res.status(500).json({ error: 'Verification processing failed' })
  }
}

/**
 * POST /api/auth/email-otp/send-code
 * Request Neon Auth to send a verification code to the given email.
 * Works for both pre-registration and existing accounts (indistinguishable response).
 */
export async function handleEmailOtpSendCode(req: Request, res: Response): Promise<void> {
  const { email } = req.body || {}

  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Valid email address is required' })
    return
  }

  const trimmedEmail = email.trim()
  const clientOrigin = (req.headers.origin as string) || (req.headers.referer as string) || 'http://localhost:5173'
  const baseUrl = getAuthBaseUrl()

  try {
    // Call Neon Auth native /email-otp/send-verification-otp endpoint with type "sign-in"
    // This works for pre-registration emails per confirmed staging behavior.
    const upstreamRes = await fetch(`${baseUrl}/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: clientOrigin
      },
      body: JSON.stringify({ email: trimmedEmail, type: 'sign-in' })
    })

    if (!upstreamRes.ok) {
      // Indistinguishable response — attacker cannot distinguish existing vs new email
      res.status(200).json({
        status: 'CODE_SENT',
        message: 'A verification code has been sent. Enter it to continue.'
      })
      return
    }

    const data = await upstreamRes.json()
    if (data?.success) {
      res.status(200).json({
        status: 'CODE_SENT',
        message: 'A verification code has been sent. Enter it to continue.'
      })
    } else {
      // Fallback — treat non-success as success for enumeration prevention
      res.status(200).json({
        status: 'CODE_SENT',
        message: 'A verification code has been sent. Enter it to continue.'
      })
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error'

    // Distinguish SMTP configuration errors from other failures
    if (message.includes('SMTP') || message.includes('not configured')) {
      res.status(503).json({ error: 'Email service unavailable. Please try again later.' })
    } else {
      // Indistinguishable response for enumeration prevention
      res.status(200).json({
        status: 'CODE_SENT',
        message: 'A verification code has been sent. Enter it to continue.'
      })
    }
  }
}
