/**
 * Rate limiting configuration for auth endpoints.

 * Each limiter gets its own PostgresRateLimitStore instance with a unique namespace prefix,
 * so counters are isolated per policy while sharing the same Neon PostgreSQL table.
 * express-rate-limit v7 validates at creation time that no Store is reused across limiters.
 *
 * Fail-closed: when PostgreSQL is unavailable, all rate-limited endpoints return 503 Service Unavailable
 * rather than fail-open (allowing unrate-limited requests through).
 */

import type { Request, Response, NextFunction } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from '../../../../packages/db/src/index.js'
import { PostgresRateLimitStore } from './rate-limit-store.js'

/** Fail-closed custom handler — returns 503 when rate-limit store is unavailable. */
function failClosedHandler (req: Request, res: Response, _next: NextFunction): void {
  res.status(503).json({ error: 'Service unavailable. Please try again later.' })
}

/** Error handler for PostgresRateLimitStore — returns false to re-throw (fail-closed). */
function rateLimitDbErrorHandler (_error: unknown): boolean {
  return false // re-throw → express-rate-limit handler will return 503
}

function makeLimiter (windowMs: number, max: number, namespacePrefix: string): ReturnType<typeof rateLimit> {
  // Each limiter MUST get its own Store instance — express-rate-limit v7 throws ERR_ERL_STORE_REUSE otherwise.
  const store = new PostgresRateLimitStore(db, `${namespacePrefix}:`, rateLimitDbErrorHandler)

  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
    keyGenerator: (req) => req.ip ?? 'unknown',
    // Fail-closed handler — when DB is down, deny all rate-limited requests (503).
    handler: failClosedHandler,
    store
  })
}

/** Strict limit for sign-up (prevent account enumeration / spam). */
export const signUpLimiter = makeLimiter(60 * 60 * 1000, 5, 'signup')

/** Moderate limit for sign-in (prevent brute-force without blocking legitimate users). */
export const signInLimiter = makeLimiter(15 * 60 * 1000, 20, 'signin')

/** General auth endpoint limiter for OAuth and other flows. */
export const authLimiter = makeLimiter(60 * 1000, 30, 'auth')

/** Tight limit for OTP request (prevent code spam). */
export const otpRequestLimiter = makeLimiter(60 * 60 * 1000, 3, 'otp_req')

/** Limit for OTP verify (prevent brute-force on codes). */
export const otpVerifyLimiter = makeLimiter(60 * 60 * 1000, 10, 'otp_ver')
