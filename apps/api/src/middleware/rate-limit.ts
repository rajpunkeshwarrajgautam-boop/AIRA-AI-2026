/**
 * Auth rate limiters use isolated namespaces in a shared PostgreSQL store.
 * A normal limit rejection is HTTP 429. A failed counter-store operation is
 * HTTP 503; neither path can reach the authentication handler.
 */
import type { RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from '../../../../packages/db/src/index.js'
import { PostgresRateLimitStore } from './rate-limit-store.js'

export function makeLimiter (windowMs: number, max: number, namespacePrefix: string, store = new PostgresRateLimitStore(db, `${namespacePrefix}:`)): RequestHandler {
  // Keep the historical namespace format so deploying the fix does not reset
  // active counters. Each policy owns its own Store instance; tests can inject an isolated store.
  const limiter = rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
    keyGenerator: (req) => req.ip ?? 'unknown',
    passOnStoreError: false,
    store
  })

  return async (req, res, next) => {
    // express-rate-limit forwards store exceptions to next(error); its
    // over-limit handler is NOT the store-error handler.
    const failClosed = () => {
      if (!res.headersSent) {
        res.status(503).json({ error: 'Service unavailable. Please try again later.' })
      }
    }
    try {
      await limiter(req, res, (error?: unknown) => {
        if (error) {
          console.error('[AuthRateLimit] Counter-store operation failed')
          failClosed()
          return
        }
        next()
      })
    } catch {
      console.error('[AuthRateLimit] Counter-store operation failed')
      failClosed()
    }
  }
}

/** Strict limit for legacy/new sign-up. */
export const signUpLimiter = makeLimiter(60 * 60 * 1000, 5, 'signup')

/** Moderate limit for password sign-in. */
export const signInLimiter = makeLimiter(15 * 60 * 1000, 20, 'signin')

/** General auth endpoint limiter. */
export const authLimiter = makeLimiter(60 * 1000, 30, 'auth')

/** Tight limit for OTP request. */
export const otpRequestLimiter = makeLimiter(60 * 60 * 1000, 3, 'otp_req')

/** Limit for OTP verification. */
export const otpVerifyLimiter = makeLimiter(60 * 60 * 1000, 10, 'otp_ver')

/** Bound new anonymous trial identities across instances; valid signed guest sessions reuse their identity. */
export const guestBootstrapLimiter = makeLimiter(24 * 60 * 60 * 1000, 5, 'guest_bootstrap')
