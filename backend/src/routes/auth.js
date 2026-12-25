import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { AppError, asyncHandler } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

function setAuthCookies(res, config, accessToken, refreshToken) {
  const base = {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.cookieSecure,
    path: '/',
  };
  res.cookie('access_token', accessToken, { ...base, maxAge: config.accessTtlSec * 1000 });
  res.cookie('refresh_token', refreshToken, { ...base, maxAge: config.refreshTtlSec * 1000 });
}

function clearAuthCookies(res, config) {
  const base = {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.cookieSecure,
    path: '/',
  };
  res.clearCookie('access_token', base);
  res.clearCookie('refresh_token', base);
}

function signTokens(user, config) {
  const accessToken = jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    config.jwtAccessSecret,
    { expiresIn: config.accessTtlSec },
  );
  const refreshToken = jwt.sign(
    { sub: user.id, type: 'refresh' },
    config.jwtRefreshSecret,
    { expiresIn: config.refreshTtlSec },
  );
  return { accessToken, refreshToken };
}

function sanitizeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    provider: user.provider || 'local',
    createdAt: user.createdAt,
  };
}

function hashResetCode(email, code) {
  return crypto.createHash('sha256').update(`${email}:${code}`).digest('hex');
}

export function createAuthRouter({ store, config, mailer, verifyGoogleToken }) {
  const router = express.Router();
  const googleClient = config.googleClientId ? new OAuth2Client(config.googleClientId) : null;
  const rlEnabled = !config.isTest || Boolean(config.enableRateLimitInTest);
  const loginLimiter = createRateLimiter({ windowMs: 60_000, max: 20, enabled: rlEnabled, bucket: 'auth_login' });
  const registerLimiter = createRateLimiter({ windowMs: 60_000, max: 10, enabled: rlEnabled, bucket: 'auth_register' });
  const forgotLimiter = createRateLimiter({ windowMs: 60_000, max: 5, enabled: rlEnabled, bucket: 'auth_forgot' });
  const resetLimiter = createRateLimiter({ windowMs: 60_000, max: 10, enabled: rlEnabled, bucket: 'auth_reset' });

  const verifyIdToken =
    verifyGoogleToken ||
    (async (idToken) => {
      if (!googleClient || !config.googleClientId) {
        throw new AppError(503, 'GOOGLE_AUTH_NOT_CONFIGURED', 'Google Sign-In is not configured on this server');
      }
      try {
        const ticket = await googleClient.verifyIdToken({
          idToken,
          audience: config.googleClientId,
        });
        const payload = ticket.getPayload();
        if (!payload || !payload.email || !payload.email_verified) {
          throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Google token is missing a verified email');
        }
        return {
          sub: String(payload.sub),
          email: String(payload.email).trim().toLowerCase(),
          name: String(payload.name || payload.email.split('@')[0]).trim(),
        };
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Google ID token verification failed');
      }
    });

  router.get('/config', (_req, res) => {
    res.json({
      authMethods: {
        emailPassword: true,
        googleSignIn: Boolean(config.googleClientId),
        passwordReset: Boolean(mailer?.isConfigured),
      },
      googleClientId: config.googleClientId || null,
      cookieSameSite: config.cookieSameSite,
    });
  });

  router.post(
    '/register',
    registerLimiter,
    asyncHandler(async (req, res) => {
      const { email, password, name } = req.body || {};
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const cleanName = typeof name === 'string' ? name.trim() : '';

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new AppError(400, 'INVALID_EMAIL', 'A valid email address is required');
      }
      if (typeof password !== 'string' || password.length < 8) {
        throw new AppError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters');
      }
      if (!cleanName || cleanName.length < 1 || cleanName.length > 100) {
        throw new AppError(400, 'INVALID_NAME', 'Name is required (1-100 characters)');
      }

      const existingId = await store.getIndex('users_by_email', cleanEmail);
      if (existingId) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }

      const id = crypto.randomUUID();
      const passwordHash = await bcrypt.hash(password, 10);
      const user = {
        id,
        email: cleanEmail,
        name: cleanName,
        provider: 'local',
        passwordHash,
        createdAt: new Date().toISOString(),
      };

      await store.set('users', id, user);
      await store.setIndex('users_by_email', cleanEmail, id);

      const { accessToken, refreshToken } = signTokens(user, config);
      setAuthCookies(res, config, accessToken, refreshToken);
      res.status(201).json({ user: sanitizeUser(user) });
    }),
  );

  router.post(
    '/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const { email, password } = req.body || {};
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!cleanEmail || typeof password !== 'string') {
        throw new AppError(400, 'INVALID_CREDENTIALS', 'Email and password are required');
      }
      const userId = await store.getIndex('users_by_email', cleanEmail);
      const user = userId ? await store.get('users', userId) : null;
      if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const { accessToken, refreshToken } = signTokens(user, config);
      setAuthCookies(res, config, accessToken, refreshToken);
      res.json({ user: sanitizeUser(user) });
    }),
  );

  router.post(
    '/google',
    asyncHandler(async (req, res) => {
      const rawToken = req.body?.idToken || req.body?.credential;
      if (typeof rawToken !== 'string' || !rawToken.trim()) {
        throw new AppError(400, 'MISSING_GOOGLE_TOKEN', 'Google idToken (or credential) is required');
      }

      const profile = await verifyIdToken(rawToken.trim());
      let userId = await store.getIndex('users_by_email', profile.email);
      let user = userId ? await store.get('users', userId) : null;
      let isNewUser = false;

      if (!user) {
        isNewUser = true;
        userId = crypto.randomUUID();
        user = {
          id: userId,
          email: profile.email,
          name: profile.name,
          provider: 'google',
          googleSub: profile.sub,
          passwordHash: null,
          createdAt: new Date().toISOString(),
        };
        await store.set('users', userId, user);
        await store.setIndex('users_by_email', profile.email, userId);
      } else if (!user.googleSub) {
        user = { ...user, googleSub: profile.sub };
        await store.set('users', user.id, user);
      }

      const { accessToken, refreshToken } = signTokens(user, config);
      setAuthCookies(res, config, accessToken, refreshToken);
      res.json({ user: sanitizeUser(user), isNewUser });
    }),
  );

  router.post(
    '/forgot-password',
    forgotLimiter,
    asyncHandler(async (req, res) => {
      if (!mailer?.isConfigured) {
        throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Transactional email (Brevo) is not configured on this server');
      }
      const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new AppError(400, 'INVALID_EMAIL', 'A valid email address is required');
      }

      const userId = await store.getIndex('users_by_email', cleanEmail);
      const user = userId ? await store.get('users', userId) : null;

      if (user) {
        const existingReset = await store.get('password_resets', cleanEmail);
        const cooldownMs = 60 * 1000;
        const withinCooldown =
          existingReset &&
          existingReset.createdAt &&
          Date.now() - Date.parse(existingReset.createdAt) < cooldownMs;

        if (!withinCooldown) {
          const code = String(crypto.randomInt(100000, 1000000));
          const expiresAt = new Date(Date.now() + config.resetCodeTtlSec * 1000).toISOString();
          await store.set('password_resets', cleanEmail, {
            email: cleanEmail,
            userId: user.id,
            codeHash: hashResetCode(cleanEmail, code),
            attempts: 0,
            expiresAt,
            createdAt: new Date().toISOString(),
          });
          await mailer.sendPasswordResetEmail({
            toEmail: user.email,
            toName: user.name,
            code,
            ttlMinutes: Math.max(1, Math.round(config.resetCodeTtlSec / 60)),
          });
        }
      }

      // Always return 200 to prevent account enumeration
      res.json({
        ok: true,
        message: 'If an account with that email exists, a password reset code has been sent.',
      });
    }),
  );

  router.post(
    '/reset-password',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const newPassword = req.body?.newPassword;

      if (!cleanEmail || !/^\d{6}$/.test(code)) {
        throw new AppError(400, 'INVALID_RESET_INPUT', 'Valid email and 6-digit reset code are required');
      }
      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        throw new AppError(400, 'WEAK_PASSWORD', 'newPassword must be at least 8 characters');
      }

      const resetRec = await store.get('password_resets', cleanEmail);
      if (!resetRec || Date.now() > Date.parse(resetRec.expiresAt)) {
        if (resetRec) await store.delete('password_resets', cleanEmail);
        throw new AppError(400, 'INVALID_OR_EXPIRED_CODE', 'Reset code is invalid or has expired');
      }

      if ((resetRec.attempts || 0) >= 5) {
        await store.delete('password_resets', cleanEmail);
        throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many invalid reset attempts; request a new code');
      }

      const candidateHash = hashResetCode(cleanEmail, code);
      if (!crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(resetRec.codeHash))) {
        await store.set('password_resets', cleanEmail, { ...resetRec, attempts: (resetRec.attempts || 0) + 1 });
        throw new AppError(400, 'INVALID_OR_EXPIRED_CODE', 'Reset code is invalid or has expired');
      }

      const user = await store.get('users', resetRec.userId);
      if (!user) {
        await store.delete('password_resets', cleanEmail);
        throw new AppError(404, 'USER_NOT_FOUND', 'User account no longer exists');
      }

      const passwordHash = await bcrypt.hash(newPassword, 10);
      await store.set('users', user.id, { ...user, passwordHash });
      await store.delete('password_resets', cleanEmail);

      res.json({ ok: true, message: 'Password updated successfully' });
    }),
  );

  router.post(
    '/refresh',
    asyncHandler(async (req, res) => {
      const token = req.cookies?.refresh_token;
      if (!token) {
        throw new AppError(401, 'MISSING_REFRESH_TOKEN', 'Refresh token cookie is missing');
      }
      let payload;
      try {
        payload = jwt.verify(token, config.jwtRefreshSecret);
      } catch {
        clearAuthCookies(res, config);
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
      }
      if (payload.type !== 'refresh') {
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid token type');
      }
      const user = await store.get('users', payload.sub);
      if (!user) {
        clearAuthCookies(res, config);
        throw new AppError(401, 'USER_NOT_FOUND', 'User account no longer exists');
      }
      const { accessToken, refreshToken } = signTokens(user, config);
      setAuthCookies(res, config, accessToken, refreshToken);
      res.json({ user: sanitizeUser(user) });
    }),
  );

  router.post('/logout', (_req, res) => {
    clearAuthCookies(res, config);
    res.json({ ok: true });
  });

  router.get(
    '/me',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const user = await store.get('users', req.user.id);
      if (!user) throw new AppError(401, 'USER_NOT_FOUND', 'User account no longer exists');
      res.json({ user: sanitizeUser(user) });
    }),
  );

  return router;
}
