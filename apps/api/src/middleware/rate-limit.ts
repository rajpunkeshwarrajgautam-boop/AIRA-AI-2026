/**
 * Rate limiting configuration for auth endpoints.
 *
 * Vercel serverless note: process-local memory stores are shared across all
 * requests hitting the same function instance but not across instances. This
 * provides meaningful protection in local/dev (single-process) and partial
 * protection in production until a Redis-backed store or Vercel edge rate
 * limiting is added. The limits below are conservative enough that even
 * per-instance leakage is unlikely to be exploitable at scale.
 */

import { rateLimit } from 'express-rate-limit'

/** Strict limit for sign-up (prevent account enumeration / spam). */
export const signUpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again later.' }
})

/** Moderate limit for sign-in (prevent brute-force without blocking legitimate users). */
export const signInLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' }
})

/** General auth endpoint limiter for OAuth and other flows. */
export const authLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
})
