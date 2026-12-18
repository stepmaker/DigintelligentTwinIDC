/**
 * 凭据加解密（方案 0.8b）
 *
 * 约定：
 *   - 主密钥来自 OPS_SECRET_KEY，必须是 32 字节的 base64 字符串；
 *   - 缺失或非法时禁止写入/解密凭据，返回 OPS-5031，不影响服务启动；
 *   - 明文使用 AES-256-GCM 加密，IV 12 字节随机（独立存 iv 列），
 *     cipher_text = base64(密文 || authTag)，key_version 预留轮换；
 *   - 对外只暴露 maskCredential 生成的元数据，禁止返回密文/明文。
 */
const {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} = require('node:crypto');
const { getOpsConfig } = require('../config');
const { OpsError } = require('../middleware/errors');

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_VERSION = 1;
const BASE64_32B_RE = /^[A-Za-z0-9+/]{43}=?$/;

/** 校验并返回主密钥 Buffer；缺失/非法直接抛 OPS-5031 */
function resolveSecretKey(env = process.env) {
  const raw = String(getOpsConfig(env).security.secretKey || '').trim();
  if (!raw) {
    throw new OpsError(
      'OPS-5031',
      '未配置 OPS_SECRET_KEY，禁止写入或解密凭据；请生成 32 字节 base64 主密钥',
      503,
    );
  }
  if (!BASE64_32B_RE.test(raw) || Buffer.from(raw, 'base64').length !== KEY_BYTES) {
    throw new OpsError('OPS-5031', 'OPS_SECRET_KEY 非法：必须为 32 字节 base64 字符串', 503);
  }
  return Buffer.from(raw, 'base64');
}

/** 主密钥是否可用（用于启动告警与接口降级） */
function hasSecretKey(env = process.env) {
  try {
    resolveSecretKey(env);
    return true;
  } catch {
    return false;
  }
}

/** 生成可直接写入 .env 的主密钥（32 字节 base64） */
function generateSecretKey() {
  return randomBytes(KEY_BYTES).toString('base64');
}

/** 兼容传入 base64 字符串或 Buffer */
function toKeyBuffer(key) {
  if (Buffer.isBuffer(key)) {
    if (key.length !== KEY_BYTES) {
      throw new OpsError('OPS-5031', 'OPS_SECRET_KEY 非法：密钥长度必须为 32 字节', 503);
    }
    return key;
  }
  if (typeof key === 'string' && key) {
    const buffer = Buffer.from(key, 'base64');
    if (!BASE64_32B_RE.test(key) || buffer.length !== KEY_BYTES) {
      throw new OpsError('OPS-5031', 'OPS_SECRET_KEY 非法：必须为 32 字节 base64 字符串', 503);
    }
    return buffer;
  }
  return resolveSecretKey();
}

/**
 * 加密明文。
 * @param {string|Buffer|object} plaintext 对象会自动 JSON.stringify
 * @param {string|Buffer} [key] 主密钥，缺省读取 OPS_SECRET_KEY
 * @returns {{ cipherText: string, iv: string, keyVersion: number }}
 */
function encryptSecret(plaintext, key) {
  if (plaintext === undefined || plaintext === null || plaintext === '') {
    throw new OpsError('OPS-4001', '凭据明文不能为空', 400);
  }
  const secret = Buffer.isBuffer(plaintext)
    ? plaintext
    : Buffer.from(typeof plaintext === 'object' ? JSON.stringify(plaintext) : String(plaintext), 'utf8');
  const keyBuffer = toKeyBuffer(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyBuffer, iv);
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
  return {
    cipherText: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64'),
    iv: iv.toString('base64'),
    keyVersion: KEY_VERSION,
  };
}

/**
 * 解密凭据；密文被篡改或密钥不匹配时抛 OPS-5032。
 * @returns {string} utf8 明文
 */
function decryptSecret(cipherText, iv, key) {
  try {
    const payload = Buffer.from(String(cipherText || ''), 'base64');
    const ivBuffer = Buffer.from(String(iv || ''), 'base64');
    if (payload.length <= TAG_BYTES || ivBuffer.length !== IV_BYTES) {
      throw new Error('密文或 IV 结构非法');
    }
    const tag = payload.subarray(payload.length - TAG_BYTES);
    const data = payload.subarray(0, payload.length - TAG_BYTES);
    const decipher = createDecipheriv(ALGORITHM, toKeyBuffer(key), ivBuffer);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof OpsError) throw error;
    throw new OpsError('OPS-5032', '凭据解密失败：密文损坏或主密钥不匹配', 500);
  }
}

/** 对外元数据：绝不包含 cipher_text / iv / 明文 */
function maskCredential(row) {
  if (!row) return null;
  return {
    credentialRef: row.credential_ref,
    credentialType: row.credential_type,
    keyVersion: row.key_version,
    status: row.status,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

module.exports = {
  resolveSecretKey,
  hasSecretKey,
  generateSecretKey,
  encryptSecret,
  decryptSecret,
  maskCredential,
  KEY_VERSION,
};
