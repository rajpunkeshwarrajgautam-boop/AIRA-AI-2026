/**
 * AIRA AI 2026 — Email delivery for OTP codes.
 * Uses nodemailer with SMTP transport configured via environment variables.
 */

import type { Transporter } from 'nodemailer'
import nodemailer from 'nodemailer'

const SMTP_HOST = process.env.SMTP_HOST || ''
const SMTP_PORT = process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587
const SMTP_SECURE = process.env.SMTP_SECURE === 'true'
const SMTP_USER = process.env.SMTP_USER || ''
const SMTP_PASS = process.env.SMTP_PASS || ''
const EMAIL_FROM = process.env.EMAIL_FROM || 'noreply@aira-ai.com'

let transporter: Transporter | null = null

/** Lazily create the SMTP transport. Returns null if no SMTP is configured. */
function getTransporter(): Transporter | null {
  if (transporter) return transporter
  if (!SMTP_HOST) return null

  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_SECURE,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined
  })

  return transporter
}

/** Send an OTP verification code to the given email address. Throws if SMTP not configured or delivery fails. */
export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const transport = getTransporter()
  if (!transport) {
    throw new Error('SMTP not configured — OTP email delivery unavailable')
  }

  try {
    await transport.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Verify your AIRA account',
      text: `Your verification code is ${code}. It expires in 5 minutes.\n\nIf you didn't request this code, ignore this email.`
    })
  } catch (err) {
    console.error('[sendOtpEmail] SMTP delivery failed for', to, ':', err instanceof Error ? err.message : 'unknown')
    throw new Error(`OTP email delivery failed: ${err instanceof Error ? err.message : 'unknown'}`)
  }
}

/** Validate that required SMTP configuration is present. Returns ok=true when configured. */
export function validateSmtpConfig(): { ok: boolean; error?: string } {
  if (!SMTP_HOST) return { ok: false, error: 'SMTP_HOST not configured — OTP email delivery will be unavailable' }
  if (SMTP_PORT <= 0 || SMTP_PORT > 65535) return { ok: false, error: `Invalid SMTP_PORT: ${SMTP_PORT}` }
  return { ok: true }
}
