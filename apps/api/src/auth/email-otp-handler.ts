/**
 * First-party BFF bridge for Neon Managed Better Auth's native email OTP.
 * Upstream owns code generation, delivery, expiry, attempts and one-time use.
 * The browser only receives a signed opaque BFF cookie and public profile.
 */
import type { Request, Response } from 'express'
import {
  bffSessionStore,
  generateSessionId,
  generateCsrfToken,
  BFF_SESSION_TTL_SECONDS,
  getAuthBaseUrl,
  fetchNeonJwtFromServer,
  setBffSessionCookie,
  verifyCsrfAndOrigin,
  type BffServerSession
} from './bff-session.js'
import { verifyNeonAuthToken } from './neon-auth-principal.js'

const CODE_SENT = {
  status: 'CODE_SENT',
  message: 'If email sign-in is available, a verification code will be sent. Enter it to continue.'
}

function validEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

/** Convert response Set-Cookie headers to the Cookie request format; do not forward attributes. */
function upstreamSessionCookies(headers: Headers): string {
  return headers.getSetCookie()
    .map(cookie => cookie.split(';', 1)[0].trim())
    .filter(Boolean)
    .join('; ')
}

function clientOrigin(req: Request): string {
  const source = req.headers.origin || req.headers.referer
  return source ? new URL(source).origin : 'http://localhost:5173'
}

function validateRequest(req: Request, res: Response): boolean {
  res.setHeader('Cache-Control', 'no-store')
  if (!verifyCsrfAndOrigin(req)) {
    res.status(403).json({ error: 'CSRF validation failed' })
    return false
  }
  return true
}

/** POST /api/auth/email-otp/sign-in */
export async function handleEmailOtpSignIn(req: Request, res: Response): Promise<void> {
  if (!validateRequest(req, res)) return

  const email = validEmail(req.body?.email)
  const code = req.body?.code
  const requestedName = req.body?.name
  if (!email) {
    res.status(400).json({ error: 'Valid email address is required' })
    return
  }
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
    res.status(400).json({ error: 'Invalid verification code' })
    return
  }
  if (requestedName !== undefined && (typeof requestedName !== 'string' || requestedName.trim().length > 100)) {
    res.status(400).json({ error: 'Invalid display name' })
    return
  }

  try {
    const baseUrl = getAuthBaseUrl()
    const origin = clientOrigin(req)
    const name = typeof requestedName === 'string' ? requestedName.trim() : undefined
    const upstreamRes = await fetch(`${baseUrl}/sign-in/email-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      signal: AbortSignal.timeout(10000),
      // Better Auth expects "otp", not "code". Optional name is used on new accounts only.
      body: JSON.stringify({ email, otp: code.trim(), ...(name ? { name } : {}) })
    })

    if (!upstreamRes.ok) {
      res.status(400).json({ error: 'Invalid verification code' })
      return
    }

    const data = await upstreamRes.json()
    const sessionToken = data?.token
    const user = data?.user
    const upstreamCookie = upstreamSessionCookies(upstreamRes.headers)
    if (typeof sessionToken !== 'string' || !sessionToken ||
        typeof user?.id !== 'string' || !user.id ||
        typeof user?.email !== 'string' || user.email.trim().toLowerCase() !== email ||
        !upstreamCookie) {
      res.status(502).json({ error: 'Verification processing failed' })
      return
    }

    // Managed Neon Auth /token requires its session cookie, not an opaque bearer
    // token. It returns a JWT, not a second user/session profile.
    const { token: jwt, expiresAt: jwtExpiresAt } = await fetchNeonJwtFromServer(sessionToken, upstreamCookie, origin)
    const principal = await verifyNeonAuthToken(jwt)
    if (principal.userId !== `neon_user_${user.id}` && principal.userId !== user.id) {
      res.status(502).json({ error: 'Verification processing failed' })
      return
    }

    const now = Date.now()
    const profile = { id: user.id, email: user.email, name: typeof user.name === 'string' ? user.name : '' }
    const session: BffServerSession = {
      id: generateSessionId(),
      userId: profile.id,
      email: profile.email,
      name: profile.name,
      sessionToken,
      upstreamCookie,
      jwt,
      jwtExpiresAt,
      csrfToken: generateCsrfToken(),
      createdAt: now,
      expiresAt: now + BFF_SESSION_TTL_SECONDS * 1000,
      lastRotatedAt: now
    }

    // Persist first, then issue cookie; a failed store cannot create a browser session.
    await bffSessionStore.set(session)
    setBffSessionCookie(res, session.id)
    res.status(200).json({ status: 'AUTHENTICATED', user: profile, csrfToken: session.csrfToken })
  } catch {
    // Do not log upstream error messages, which may contain email or credentials.
    console.error('[EmailOtpHandler] OTP sign-in processing failed')
    res.status(503).json({ error: 'Verification processing failed. Please request a new code and try again.' })
  }
}

/** POST /api/auth/email-otp/send-code */
export async function handleEmailOtpSendCode(req: Request, res: Response): Promise<void> {
  if (!validateRequest(req, res)) return

  const email = validEmail(req.body?.email)
  if (!email) {
    res.status(400).json({ error: 'Valid email address is required' })
    return
  }

  try {
    const baseUrl = getAuthBaseUrl()
    const upstreamRes = await fetch(`${baseUrl}/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: clientOrigin(req) },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ email, type: 'sign-in' })
    })
    // Keep the response identical for existing/new addresses, including upstream
    // address-specific rejection. Record a safe diagnostic for operators.
    if (!upstreamRes.ok) {
      console.warn('[EmailOtpHandler] OTP send upstream rejected request', upstreamRes.status)
    }
    res.status(200).json(CODE_SENT)
  } catch {
    console.error('[EmailOtpHandler] OTP delivery service request failed')
    // Do not claim successful delivery. The same neutral acknowledgement protects
    // account privacy even when different addresses produce different failures.
    res.status(200).json(CODE_SENT)
  }
}
