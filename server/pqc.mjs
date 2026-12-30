import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';

const PQC_PREFIX = 'pqc1:';
const AAD_PREFIX = 'vti-pqc1:';

let cachedKeyState = null;

function ensureKeyMaterial() {
  const keyPath = config.pqcKeyPath;
  if (cachedKeyState && cachedKeyState.keyPath === keyPath) {
    return cachedKeyState;
  }

  fs.mkdirSync(path.dirname(keyPath), { recursive: true });

  let raw;
  if (fs.existsSync(keyPath)) {
    raw = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  } else {
    const mlKem = crypto.generateKeyPairSync('ml-kem-1024');
    const x25519 = crypto.generateKeyPairSync('x25519');
    const mlKemPubDer = mlKem.publicKey.export({ type: 'spki', format: 'der' });
    const mlKemPrivDer = mlKem.privateKey.export({ type: 'pkcs8', format: 'der' });
    const x25519PubDer = x25519.publicKey.export({ type: 'spki', format: 'der' });
    const x25519PrivDer = x25519.privateKey.export({ type: 'pkcs8', format: 'der' });
    const blindIndexKey = crypto.randomBytes(32);
    const keyId = crypto
      .createHash('sha256')
      .update(mlKemPubDer)
      .update(x25519PubDer)
      .digest('hex')
      .slice(0, 8);

    raw = {
      version: 1,
      algorithm: 'ML-KEM-1024 + X25519 + AES-256-GCM',
      nistStandard: 'FIPS 203 (Level 5)',
      keyId,
      createdAt: new Date().toISOString(),
      mlKemPublicSpki: mlKemPubDer.toString('base64'),
      mlKemPrivatePkcs8: mlKemPrivDer.toString('base64'),
      x25519PublicSpki: x25519PubDer.toString('base64'),
      x25519PrivatePkcs8: x25519PrivDer.toString('base64'),
      blindIndexKey: blindIndexKey.toString('base64'),
    };

    const tmpPath = `${keyPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(raw, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, keyPath);
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems.
    }
  }

  const mlKemPub = crypto.createPublicKey({ key: Buffer.from(raw.mlKemPublicSpki, 'base64'), format: 'der', type: 'spki' });
  const mlKemPriv = crypto.createPrivateKey({ key: Buffer.from(raw.mlKemPrivatePkcs8, 'base64'), format: 'der', type: 'pkcs8' });
  const x25519Pub = crypto.createPublicKey({ key: Buffer.from(raw.x25519PublicSpki, 'base64'), format: 'der', type: 'spki' });
  const x25519Priv = crypto.createPrivateKey({ key: Buffer.from(raw.x25519PrivatePkcs8, 'base64'), format: 'der', type: 'pkcs8' });
  const blindIndexKey = Buffer.from(raw.blindIndexKey, 'base64');

  cachedKeyState = {
    keyPath,
    keyId: raw.keyId,
    algorithm: raw.algorithm || 'ML-KEM-1024 + X25519 + AES-256-GCM',
    nistStandard: raw.nistStandard || 'FIPS 203 (Level 5)',
    mlKemPub,
    mlKemPriv,
    x25519Pub,
    x25519Priv,
    blindIndexKey,
  };
  return cachedKeyState;
}

export function resetPqcKeyCache() {
  cachedKeyState = null;
}

export function isPqcEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PQC_PREFIX);
}

export function getPqcInfo() {
  const keys = ensureKeyMaterial();
  return {
    enabled: true,
    algorithm: keys.algorithm,
    nistStandard: keys.nistStandard,
    keyId: keys.keyId,
  };
}

export function blindIndexEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return '';
  const keys = ensureKeyMaterial();
  return crypto.createHmac('sha3-256', keys.blindIndexKey).update(normalized).digest('hex');
}

export function encryptPii(plaintext, aad = '') {
  if (plaintext === null || plaintext === undefined) return '';
  const text = String(plaintext);
  if (!text) return '';
  if (isPqcEncrypted(text)) return text;

  const keys = ensureKeyMaterial();
  const { ciphertext: kemCt, sharedKey: pqSecret } = crypto.encapsulate(keys.mlKemPub);
  const eph = crypto.generateKeyPairSync('x25519');
  const classicSecret = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: keys.x25519Pub });
  const ephPubDer = eph.publicKey.export({ type: 'spki', format: 'der' });

  const info = Buffer.from(`${AAD_PREFIX}${aad}`, 'utf8');
  const dek = Buffer.from(
    crypto.hkdfSync('sha256', Buffer.concat([pqSecret, classicSecret]), kemCt.subarray(0, 32), info, 32)
  );
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  cipher.setAAD(info);
  const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PQC_PREFIX}${[
    keys.keyId,
    kemCt.toString('base64'),
    ephPubDer.toString('base64'),
    iv.toString('base64'),
    tag.toString('base64'),
    ct.toString('base64'),
  ].join(':')}`;
}

export function decryptPii(stored, aad = '') {
  if (stored === null || stored === undefined) return '';
  const text = String(stored);
  if (!text) return '';
  if (!isPqcEncrypted(text)) return text;

  const parts = text.slice(PQC_PREFIX.length).split(':');
  if (parts.length !== 6) {
    throw new Error('Format ciphertext PQC tidak valid.');
  }
  const [, kemCtB64, ephPubB64, ivB64, tagB64, ctB64] = parts;
  const keys = ensureKeyMaterial();
  const kemCt = Buffer.from(kemCtB64, 'base64');
  const ephPub = crypto.createPublicKey({ key: Buffer.from(ephPubB64, 'base64'), format: 'der', type: 'spki' });
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ct = Buffer.from(ctB64, 'base64');

  const pqSecret = crypto.decapsulate(keys.mlKemPriv, kemCt);
  const classicSecret = crypto.diffieHellman({ privateKey: keys.x25519Priv, publicKey: ephPub });
  const info = Buffer.from(`${AAD_PREFIX}${aad}`, 'utf8');
  const dek = Buffer.from(
    crypto.hkdfSync('sha256', Buffer.concat([pqSecret, classicSecret]), kemCt.subarray(0, 32), info, 32)
  );
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
  decipher.setAAD(info);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}
