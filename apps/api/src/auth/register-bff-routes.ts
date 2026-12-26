import type { Express, Request, Response } from 'express';
import { signUpLimiter, signInLimiter, authLimiter, otpRequestLimiter, otpVerifyLimiter, guestBootstrapLimiter } from '../middleware/rate-limit.js';
import {
  handleBffSignUp,
  handleBffSignIn,
  handleBffOAuthExchange,
  handleBffOAuthGoogleStart,
  handleBffOAuthGoogleCallback,
  handleBffOAuthGithubStart,
  handleBffOAuthGithubCallback,
  handleBffOAuthLinkStart,
  handleBffGetProviders,
  handleBffUnlinkProvider,
  handleBffRecoveryRequest,
  handleBffRecoveryGuidance,
  handleBffRequestPasswordReset,
  handleBffResetPassword,
  handleBffSession,
  handleBffSignOut
} from './bff-session.js';
import { handleEmailOtpSignIn, handleEmailOtpSendCode } from './email-otp-handler.js';

/**
 * Register the first-party BFF routes after authentication and CSRF middleware.
 * This preserves the established HTTP methods, paths and failure status codes.
 * Route order matters: the caller mounts all security middleware first.
 */
export function registerBffRoutes(app: Express): void {
  // ── Auth endpoints with rate limiters ───────────────────────────────
  app.post('/api/auth/sign-in', signInLimiter, (req: Request, res: Response) => {
    handleBffSignIn(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'BFF sign in failed' });
    });
  });
  app.post('/api/auth/sign-up', signUpLimiter, (req: Request, res: Response) => {
    handleBffSignUp(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'BFF sign up failed' });
    });
  });

  // ── Native Neon Auth Email OTP (replaces custom OTP challenge store) ──
  app.post('/api/auth/email-otp/send-code', otpRequestLimiter, (req: Request, res: Response) => {
    handleEmailOtpSendCode(req, res).catch(() => {
      res.status(503).json({ error: 'Email verification temporarily unavailable' });
    });
  });
  app.post('/api/auth/email-otp/sign-in', otpVerifyLimiter, (req: Request, res: Response) => {
    handleEmailOtpSignIn(req, res).catch(() => {
      res.status(503).json({ error: 'Verification processing failed' });
    });
  });

  app.post('/api/auth/request-password-reset', authLimiter, (req: Request, res: Response) => {
    handleBffRequestPasswordReset(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Password reset request failed' });
    });
  });
  app.post('/api/auth/oauth-exchange', (req: Request, res: Response) => {
    handleBffOAuthExchange(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'BFF OAuth exchange failed' });
    });
  });
  app.post('/api/auth/oauth/google/start', (req: Request, res: Response) => {
    handleBffOAuthGoogleStart(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'OAuth start failed' });
    });
  });
  app.get('/api/auth/oauth/google/start', (req: Request, res: Response) => {
    handleBffOAuthGoogleStart(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'OAuth start failed' });
    });
  });
  app.get('/api/auth/oauth/google/callback', (req: Request, res: Response) => {
    handleBffOAuthGoogleCallback(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'OAuth callback failed' });
    });
  });
  app.post('/api/auth/oauth/github/start', (req: Request, res: Response) => {
    handleBffOAuthGithubStart(req, res).catch(() => {
      res.status(502).json({ error: 'GitHub OAuth start failed' });
    });
  });
  app.get('/api/auth/oauth/github/start', (req: Request, res: Response) => {
    handleBffOAuthGithubStart(req, res).catch(() => {
      res.status(502).json({ error: 'GitHub OAuth start failed' });
    });
  });
  app.get('/api/auth/oauth/github/callback', (req: Request, res: Response) => {
    handleBffOAuthGithubCallback(req, res).catch(() => {
      res.status(502).json({ error: 'GitHub OAuth callback failed' });
    });
  });
  app.get('/api/auth/oauth/google/link', (req: Request, res: Response) => {
    handleBffOAuthLinkStart(req, res, 'google').catch((err) => {
      res.status(500).json({ error: err.message || 'OAuth linking start failed' });
    });
  });
  app.get('/api/auth/oauth/github/link', (req: Request, res: Response) => {
    handleBffOAuthLinkStart(req, res, 'github').catch((err) => {
      res.status(500).json({ error: err.message || 'OAuth linking start failed' });
    });
  });
  app.get('/api/auth/providers', (req: Request, res: Response) => {
    handleBffGetProviders(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Failed to get providers' });
    });
  });
  app.post('/api/auth/providers/:provider/unlink', (req: Request, res: Response) => {
    handleBffUnlinkProvider(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Failed to unlink provider' });
    });
  });
  app.get('/api/auth/recovery/guidance', (req: Request, res: Response) => {
    handleBffRecoveryGuidance(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Failed to get recovery guidance' });
    });
  });
  app.post('/api/auth/recovery/request', (req: Request, res: Response) => {
    handleBffRecoveryRequest(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Failed to submit recovery request' });
    });
  });
  app.post('/api/auth/reset-password', (req: Request, res: Response) => {
    handleBffResetPassword(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'Password reset failed' });
    });
  });
  app.get('/api/auth/session', (req, res) => {
    handleBffSession(req, res).catch(() => {
      // Session middleware may throw UNAUTHORIZED_SESSION for stale cookies;
      // treat as anonymous rather than leaking a server error to the browser.
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ status: 'ANONYMOUS', user: null });
    });
  });
  app.post('/api/auth/session', (req, res, next) => {
    // A valid existing principal does not mint a new trial identity and need not
    // consume the creation budget. The session handler still verifies the cookie.
    if ((req as any).user?.id || (req as any).managedIdentity || req.headers.authorization) return next();
    return guestBootstrapLimiter(req, res, next);
  }, (req, res) => {
    // POST explicitly establishes a chat-only signed guest session; GET never mints one.
    handleBffSession(req, res, true).catch(() => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({ error: 'Session bootstrap temporarily unavailable' });
    });
  });
  app.post('/api/auth/sign-out', (req: Request, res: Response) => {
    handleBffSignOut(req, res).catch((err) => {
      res.status(500).json({ error: err.message || 'BFF sign out failed' });
    });
  });
}
