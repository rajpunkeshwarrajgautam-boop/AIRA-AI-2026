/**
 * Rate limiting configuration for auth endpoints.
 *
 * Uses a Neon PostgreSQL-backed store (PostgresRateLimitStore) so counters are shared
 * across all Vercel serverless instances — eliminating per-instance leakage that lets
 * attackers bypass limits by rotating through cold instances.
 */

import { rateLimit } from 'express-rate-limit'
import { PostgresRateLimitStore } from './rate-limit-store.js'

const store = new PostgresRateLimitStore()

/** Strict limit for sign-up (prevent account enumeration / spam). */
export const signUpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again later.' },
  keyGenerator: (req) => req.ip ?? 'unknown',
  store
})

/** Moderate limit for sign-in (prevent brute-force without blocking legitimate users). */
export const signInLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
  keyGenerator: (req) => req.ip ?? 'unknown',
  store
})

/** General auth endpoint limiter for OAuth and other flows. */
export const authLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
  keyGenerator: (req) => req.ip ?? 'unknown',
  store
})
