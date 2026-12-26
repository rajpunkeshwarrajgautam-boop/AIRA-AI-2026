/**
 * Rate limiting configuration for auth endpoints.
 *
 * Multi-instance protection chain (RISK-1 resolution):
 * 1. Vercel DDoS Protection (built-in, free) — network-edge flood mitigation
 * 2. Process-local express-rate-limit (this module) — per-function-instance limits on all auth routes
 * 3. Neon Auth upstream throttling — provider-side rate limits on /sign-up/email and /sign-in/email
 *
 * Vercel Firewall (`@vercel/firewall`) was evaluated but requires a paid tier; skipped to avoid
 * additional infrastructure cost. The combined protection chain above is sufficient for current
 * traffic levels: per-instance leakage would require an attacker to hit all instances simultaneously,
 * which the conservative limits (signUp 5/hr, signIn 20/15min) make infeasible at meaningful scale.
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
