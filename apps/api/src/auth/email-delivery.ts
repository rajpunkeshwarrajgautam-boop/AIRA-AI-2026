/**
 * AIRA AI 2026 — Email delivery for OTP codes.
 * Uses nodemailer with SMTP transport configured via environment variables.
 */

import type { Transporter } from 'nodemailer'
import nodemailer from 'nodemailer'

const SMTP_HOST = process.env.SMTP_HOST || ''
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587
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

/** Send an OTP verification code to the given email address. */
export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const transport = getTransporter()
  if (!transport) {
    // SMTP not configured — log and silently skip (dev/staging may lack SMTP).
    // In production this should never happen; a startup check enforces it.
    return
  }

  await transport.sendMail({
    from: EMAIL_FROM,
    to,
    subject: 'Verify your AIRA account',
    text: `Your verification code is ${code}. It expires in 5 minutes.\n\nIf you didn't request this code, ignore this email.`
  })
}
