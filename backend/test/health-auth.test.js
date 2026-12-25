import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { CookieJar, startTestServer } from './helpers.js';

describe('Health, Config, Auth (Local + Google OAuth + Brevo Reset) & Isolation', () => {
  it('fails fast in production when JWT secrets are missing', () => {
    assert.throws(
      () => loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: '', JWT_REFRESH_SECRET: '' }),
      /JWT_ACCESS_SECRET/,
    );
  });

  it('serves /api/health with X-Request-Id and COOP header', async () => {
    const ctx = await startTestServer();
    try {
      const res = await ctx.request('/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'ok');
      assert.equal(res.body.dbAdapter, 'memory');
      assert.ok(res.headers.get('x-request-id'));
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    } finally {
      await ctx.close();
    }
  });

  it('supports register, me, refresh, logout, login, and blocks unauthenticated dataset access', async () => {
    const ctx = await startTestServer();
    try {
      const unauth = await ctx.request('/api/datasets');
      assert.equal(unauth.status, 401);
      assert.equal(unauth.body.error.code, 'UNAUTHORIZED');

      const { jar, user } = await ctx.registerAndLogin('alice@example.com', 'Alice');
      assert.equal(user.email, 'alice@example.com');

      const me = await ctx.request('/api/auth/me', { jar });
      assert.equal(me.status, 200);
      assert.equal(me.body.user.id, user.id);

      const refreshed = await ctx.request('/api/auth/refresh', { method: 'POST', jar });
      assert.equal(refreshed.status, 200);

      const loggedOut = await ctx.request('/api/auth/logout', { method: 'POST', jar });
      assert.equal(loggedOut.status, 200);

      const afterLogout = await ctx.request('/api/auth/me', { jar });
      assert.equal(afterLogout.status, 401);

      const jar2 = new CookieJar();
      const login = await ctx.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'alice@example.com', password: 'password123' },
        jar: jar2,
      });
      assert.equal(login.status, 200);
      assert.equal(login.body.user.id, user.id);
    } finally {
      await ctx.close();
    }
  });

  it('supports Google OAuth sign-in and Brevo password reset lifecycle', async () => {
    const sentEmails = [];
    const ctx = await startTestServer({
      GOOGLE_CLIENT_ID: 'test-google-client-id.apps.googleusercontent.com',
      verifyGoogleToken: async (token) => {
        if (token !== 'valid-google-jwt') {
          throw new Error('bad token');
        }
        return { sub: 'google-sub-123', email: 'guser@example.com', name: 'Google User' };
      },
      mailer: {
        isConfigured: true,
        async sendPasswordResetEmail(payload) {
          sentEmails.push(payload);
          return { sent: true };
        },
      },
    });
    try {
      const cfg = await ctx.request('/api/auth/config');
      assert.equal(cfg.status, 200);
      assert.equal(cfg.body.authMethods.googleSignIn, true);
      assert.equal(cfg.body.authMethods.passwordReset, true);

      // Google Sign-In creates user on first login
      const gJar = new CookieJar();
      const gLogin = await ctx.request('/api/auth/google', {
        method: 'POST',
        body: { credential: 'valid-google-jwt' },
        jar: gJar,
      });
      assert.equal(gLogin.status, 200);
      assert.equal(gLogin.body.isNewUser, true);
      assert.equal(gLogin.body.user.email, 'guser@example.com');

      const gMe = await ctx.request('/api/auth/me', { jar: gJar });
      assert.equal(gMe.status, 200);
      assert.equal(gMe.body.user.provider, 'google');

      // Forgot + Reset password flow
      await ctx.registerAndLogin('resetme@example.com', 'Reset User', 'oldPassword1');
      const forgot = await ctx.request('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'resetme@example.com' },
      });
      assert.equal(forgot.status, 200);
      assert.equal(sentEmails.length, 1);
      const otp = sentEmails[0].code;
      assert.match(otp, /^\d{6}$/);

      // Wrong code fails
      const badReset = await ctx.request('/api/auth/reset-password', {
        method: 'POST',
        body: { email: 'resetme@example.com', code: '000000', newPassword: 'newPassword2' },
      });
      assert.equal(badReset.status, 400);

      // Correct code succeeds
      const goodReset = await ctx.request('/api/auth/reset-password', {
        method: 'POST',
        body: { email: 'resetme@example.com', code: otp, newPassword: 'newPassword2' },
      });
      assert.equal(goodReset.status, 200);

      // New password works for login
      const jarNew = new CookieJar();
      const loginNew = await ctx.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'resetme@example.com', password: 'newPassword2' },
        jar: jarNew,
      });
      assert.equal(loginNew.status, 200);
    } finally {
      await ctx.close();
    }
  });

  it('enforces 403 FORBIDDEN isolation between two user accounts', async () => {
    const ctx = await startTestServer();
    try {
      const alice = await ctx.registerAndLogin('alice@example.com', 'Alice');
      const bob = await ctx.registerAndLogin('bob@example.com', 'Bob');

      const committed = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar: alice.jar,
        body: { sampleId: 'small', mode: 'commit', autoClean: false, name: 'Alice Small' },
      });
      assert.equal(committed.status, 201);
      const datasetId = committed.body.dataset.id;

      const bobGet = await ctx.request(`/api/datasets/${datasetId}`, { jar: bob.jar });
      assert.equal(bobGet.status, 403);
      assert.equal(bobGet.body.error.code, 'FORBIDDEN');

      const bobPut = await ctx.request(`/api/datasets/${datasetId}`, {
        method: 'PUT',
        jar: bob.jar,
        body: { expectedVersion: 1, name: 'Hacked' },
      });
      assert.equal(bobPut.status, 403);

      const bobExport = await ctx.request(`/api/datasets/${datasetId}/export`, { jar: bob.jar });
      assert.equal(bobExport.status, 403);

      const bobDelete = await ctx.request(`/api/datasets/${datasetId}`, { method: 'DELETE', jar: bob.jar });
      assert.equal(bobDelete.status, 403);

      const bobList = await ctx.request('/api/datasets', { jar: bob.jar });
      assert.equal(bobList.status, 200);
      assert.equal(bobList.body.datasets.length, 0);
    } finally {
      await ctx.close();
    }
  });

  it('enforces auth rate limiting (429 RATE_LIMITED + Retry-After) when enabled', async () => {
    const ctx = await startTestServer({
      enableRateLimitInTest: true,
      mailer: {
        isConfigured: true,
        async sendPasswordResetEmail() {
          return { sent: true };
        },
      },
    });
    try {
      // forgot-password allows 5/min per IP -> 6th call must return 429 RATE_LIMITED
      for (let i = 0; i < 5; i += 1) {
        const r = await ctx.request('/api/auth/forgot-password', {
          method: 'POST',
          body: { email: `nobody${i}@example.com` },
        });
        assert.equal(r.status, 200);
      }
      const blocked = await ctx.request('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'nobody5@example.com' },
      });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    } finally {
      await ctx.close();
    }
  });
});
