import crypto from 'node:crypto';
import fs from 'node:fs';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';

function deepClone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function encodeKey(key) {
  return Buffer.from(String(key), 'utf8').toString('base64url');
}

function loadServiceAccount(config) {
  if (config.firebaseServiceAccountJson) {
    const raw = config.firebaseServiceAccountJson.trim();
    const jsonText = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    return JSON.parse(jsonText);
  }
  if (config.firebaseServiceAccountPath) {
    if (!fs.existsSync(config.firebaseServiceAccountPath)) {
      throw new Error(`Firebase service account file not found at configured FIREBASE_SERVICE_ACCOUNT_PATH`);
    }
    return JSON.parse(fs.readFileSync(config.firebaseServiceAccountPath, 'utf8'));
  }
  throw new Error('Firebase adapter requires FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON');
}

class MemoryStore {
  constructor() {
    this.adapter = 'memory';
    this.collections = new Map();
    this.indexes = new Map();
    this.ownerSummaries = new Map();
  }

  _col(name) {
    if (!this.collections.has(name)) this.collections.set(name, new Map());
    return this.collections.get(name);
  }

  _idx(name) {
    if (!this.indexes.has(name)) this.indexes.set(name, new Map());
    return this.indexes.get(name);
  }

  async get(col, id) {
    const v = this._col(col).get(String(id));
    return v === undefined ? null : deepClone(v);
  }

  async set(col, id, data) {
    this._col(col).set(String(id), deepClone(data));
    return deepClone(data);
  }

  async delete(col, id) {
    return this._col(col).delete(String(id));
  }

  async list(col, predicate = null) {
    const out = [];
    for (const val of this._col(col).values()) {
      const cloned = deepClone(val);
      if (!predicate || predicate(cloned)) out.push(cloned);
    }
    return out;
  }

  async getIndex(col, key) {
    const v = this._idx(col).get(String(key));
    return v === undefined ? null : deepClone(v);
  }

  async setIndex(col, key, val) {
    this._idx(col).set(String(key), deepClone(val));
  }

  async deleteIndex(col, key) {
    return this._idx(col).delete(String(key));
  }

  _ownerBucket(col, ownerId) {
    const k = `${col}::${ownerId}`;
    if (!this.ownerSummaries.has(k)) this.ownerSummaries.set(k, new Map());
    return this.ownerSummaries.get(k);
  }

  async setOwnerSummary(col, ownerId, id, summary) {
    this._ownerBucket(col, ownerId).set(String(id), deepClone(summary));
  }

  async deleteOwnerSummary(col, ownerId, id) {
    return this._ownerBucket(col, ownerId).delete(String(id));
  }

  async listOwnerSummaries(col, ownerId) {
    return [...this._ownerBucket(col, ownerId).values()].map(deepClone);
  }

  async close() {
    this.collections.clear();
    this.indexes.clear();
    this.ownerSummaries.clear();
  }
}

class FirebaseRtdbStore {
  constructor(config) {
    if (!config.firebaseDatabaseUrl) {
      throw new Error('Firebase adapter requires FIREBASE_DATABASE_URL');
    }
    this.adapter = 'firebase';
    this.rootPath = config.firebaseRootPath || 'ai_scheduling_v1';
    const serviceAccount = loadServiceAccount(config);
    const appName = `ai-sched-${crypto.randomUUID()}`;
    this.adminApp = initializeApp(
      {
        credential: cert(serviceAccount),
        databaseURL: config.firebaseDatabaseUrl,
      },
      appName,
    );
    this.db = getDatabase(this.adminApp);
  }

  _colRef(col, id = null) {
    const base = `${this.rootPath}/collections/${encodeKey(col)}`;
    return this.db.ref(id === null ? base : `${base}/${encodeKey(id)}`);
  }

  _idxRef(col, key) {
    return this.db.ref(`${this.rootPath}/indexes/${encodeKey(col)}/${encodeKey(key)}`);
  }

  _ownerSumRef(col, ownerId, id = null) {
    const base = `${this.rootPath}/owner_summaries/${encodeKey(col)}/${encodeKey(ownerId)}`;
    return this.db.ref(id === null ? base : `${base}/${encodeKey(id)}`);
  }

  async get(col, id) {
    const snap = await this._colRef(col, id).once('value');
    const raw = snap.val();
    if (!raw || typeof raw.payloadJson !== 'string') return null;
    return JSON.parse(raw.payloadJson);
  }

  async set(col, id, data) {
    const cloned = deepClone(data);
    await this._colRef(col, id).set({
      payloadJson: JSON.stringify(cloned),
      updatedAt: new Date().toISOString(),
    });
    return cloned;
  }

  async delete(col, id) {
    await this._colRef(col, id).remove();
    return true;
  }

  async list(col, predicate = null) {
    const snap = await this._colRef(col).once('value');
    const map = snap.val();
    if (!map || typeof map !== 'object') return [];
    const out = [];
    for (const entry of Object.values(map)) {
      if (!entry || typeof entry.payloadJson !== 'string') continue;
      const item = JSON.parse(entry.payloadJson);
      if (!predicate || predicate(item)) out.push(item);
    }
    return out;
  }

  async getIndex(col, key) {
    const snap = await this._idxRef(col, key).once('value');
    const raw = snap.val();
    if (!raw || typeof raw.valueJson !== 'string') return null;
    return JSON.parse(raw.valueJson);
  }

  async setIndex(col, key, val) {
    await this._idxRef(col, key).set({
      valueJson: JSON.stringify(val),
      updatedAt: new Date().toISOString(),
    });
  }

  async deleteIndex(col, key) {
    await this._idxRef(col, key).remove();
    return true;
  }

  async setOwnerSummary(col, ownerId, id, summary) {
    await this._ownerSumRef(col, ownerId, id).set({
      payloadJson: JSON.stringify(deepClone(summary)),
      updatedAt: new Date().toISOString(),
    });
  }

  async deleteOwnerSummary(col, ownerId, id) {
    await this._ownerSumRef(col, ownerId, id).remove();
    return true;
  }

  async listOwnerSummaries(col, ownerId) {
    const snap = await this._ownerSumRef(col, ownerId).once('value');
    const map = snap.val();
    if (!map || typeof map !== 'object') return [];
    const out = [];
    for (const entry of Object.values(map)) {
      if (!entry || typeof entry.payloadJson !== 'string') continue;
      out.push(JSON.parse(entry.payloadJson));
    }
    return out;
  }

  async close() {
    try {
      this.db.goOffline();
    } catch {
      // ignore
    }
    await deleteApp(this.adminApp);
  }
}

export function createStore(config) {
  if (config.dbAdapter === 'memory') {
    return new MemoryStore();
  }
  if (config.dbAdapter === 'firebase') {
    return new FirebaseRtdbStore(config);
  }
  throw new Error(`Unsupported DB_ADAPTER "${config.dbAdapter}". Supported: memory, firebase`);
}
