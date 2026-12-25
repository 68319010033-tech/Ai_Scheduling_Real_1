import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

export class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  capture(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header() {
    if (this.cookies.size === 0) return '';
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

export async function startTestServer(overrides = {}) {
  const app = createApp({ NODE_ENV: 'test', dbAdapter: 'memory', ...overrides });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(path, options = {}) {
    const { method = 'GET', body, headers = {}, jar, isRaw = false } = options;
    const reqHeaders = { ...headers };
    if (jar && jar.header()) {
      reqHeaders.cookie = jar.header();
    }

    let fetchBody = body;
    if (body !== undefined && !(body instanceof FormData) && !Buffer.isBuffer(body) && typeof body !== 'string') {
      reqHeaders['content-type'] = 'application/json';
      fetchBody = JSON.stringify(body);
    }

    const res = await fetch(`${baseUrl}${path}`, { method, headers: reqHeaders, body: fetchBody });
    if (jar) jar.capture(res);

    if (isRaw) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, buffer: buf };
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, body: json };
  }

  async function registerAndLogin(email, name = 'Tester', password = 'password123') {
    const jar = new CookieJar();
    const res = await request('/api/auth/register', {
      method: 'POST',
      body: { email, password, name },
      jar,
    });
    assert.equal(res.status, 201, `Register failed: ${JSON.stringify(res.body)}`);
    return { jar, user: res.body.user };
  }

  async function close() {
    app.locals.jobQueue?.shutdown();
    await new Promise((resolve) => server.close(resolve));
    await app.locals.store.close();
  }

  return { app, baseUrl, request, registerAndLogin, close };
}
