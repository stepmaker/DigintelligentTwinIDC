/**
 * 凭据加密与通知渠道校验验收（步骤 0.8b）
 *
 * 覆盖：
 *   - AES-256-GCM 加解密往返、随机 IV、篡改/错密钥拒绝；
 *   - 主密钥缺失或长度非法时返回 OPS-5031；
 *   - 凭据元数据不含 cipher_text / iv / 明文；
 *   - 渠道 config_json 敏感键拦截与必填项校验。
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  encryptSecret,
  decryptSecret,
  maskCredential,
  resolveSecretKey,
  hasSecretKey,
  generateSecretKey,
} = require('../ops/linkage/credential.js');
const {
  validateChannelPayload,
  validateChannelConfig,
  assertNoSensitiveConfig,
} = require('../ops/modules/alert.js');

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('主密钥校验', () => {
  it('接受 32 字节 base64 密钥', () => {
    expect(resolveSecretKey({ OPS_SECRET_KEY: KEY })).toHaveLength(32);
    expect(hasSecretKey({ OPS_SECRET_KEY: KEY })).toBe(true);
  });

  it('缺失密钥返回 OPS-5031', () => {
    const error = captureError(() => resolveSecretKey({}));
    expect(error?.errorCode).toBe('OPS-5031');
    expect(hasSecretKey({})).toBe(false);
  });

  it('长度非 32 字节返回 OPS-5031', () => {
    const shortKey = randomBytes(16).toString('base64');
    expect(captureError(() => resolveSecretKey({ OPS_SECRET_KEY: shortKey }))?.errorCode).toBe(
      'OPS-5031',
    );
    expect(captureError(() => resolveSecretKey({ OPS_SECRET_KEY: 'not-base64' }))?.errorCode).toBe(
      'OPS-5031',
    );
  });

  it('generateSecretKey 产出可用密钥', () => {
    expect(resolveSecretKey({ OPS_SECRET_KEY: generateSecretKey() })).toHaveLength(32);
  });
});

describe('AES-256-GCM 加解密', () => {
  it('字符串与对象均可往返', () => {
    const text = encryptSecret('snmp-community-123', KEY);
    expect(decryptSecret(text.cipherText, text.iv, KEY)).toBe('snmp-community-123');

    const secret = { username: 'ops', password: 'p@ss' };
    const json = encryptSecret(secret, KEY);
    expect(JSON.parse(decryptSecret(json.cipherText, json.iv, KEY))).toEqual(secret);
  });

  it('每次加密使用随机 IV，密文不同', () => {
    const first = encryptSecret('same-value', KEY);
    const second = encryptSecret('same-value', KEY);
    expect(first.iv).not.toBe(second.iv);
    expect(first.cipherText).not.toBe(second.cipherText);
    expect(first.keyVersion).toBe(1);
  });

  it('密文被篡改时解密失败并返回 OPS-5032', () => {
    const encrypted = encryptSecret('movable-secret', KEY);
    const tampered = Buffer.from(encrypted.cipherText, 'base64');
    tampered[0] ^= 0xff;
    const error = captureError(() =>
      decryptSecret(tampered.toString('base64'), encrypted.iv, KEY),
    );
    expect(error?.errorCode).toBe('OPS-5032');
  });

  it('使用错误主密钥解密失败并返回 OPS-5032', () => {
    const encrypted = encryptSecret('movable-secret', KEY);
    const error = captureError(() => decryptSecret(encrypted.cipherText, encrypted.iv, OTHER_KEY));
    expect(error?.errorCode).toBe('OPS-5032');
  });

  it('空明文拒绝写入', () => {
    expect(captureError(() => encryptSecret('', KEY))?.errorCode).toBe('OPS-4001');
  });
});

describe('凭据元数据脱敏', () => {
  it('只返回 ref/type/status 等元数据，不含密文与 IV', () => {
    const row = {
      id: 9,
      credential_ref: 'cred_snmp_dc01',
      credential_type: 'snmp',
      cipher_text: 'cipher-blob',
      iv: 'iv-blob',
      key_version: 1,
      status: 1,
      create_time: '2026-11-25 10:00:00',
      update_time: '2026-11-25 10:00:00',
      create_by: 'admin',
    };
    const masked = maskCredential(row);
    expect(Object.keys(masked).sort()).toEqual(
      ['createTime', 'credentialRef', 'credentialType', 'keyVersion', 'status', 'updateTime'].sort(),
    );
    expect(JSON.stringify(masked)).not.toContain('cipher');
    expect(JSON.stringify(masked)).not.toContain(row.cipher_text);
    expect(JSON.stringify(masked)).not.toContain(row.iv);
  });
});

describe('通知渠道配置校验', () => {
  const validWebhook = {
    channelCode: 'ops_webhook',
    channelName: '运维 Webhook',
    channelType: 'webhook',
    configJson: { url: 'https://alert.example.com/hook' },
  };

  it('合法 webhook 通过', () => {
    expect(() => validateChannelPayload(validWebhook)).not.toThrow();
    expect(() => validateChannelConfig('webhook', validWebhook.configJson)).not.toThrow();
  });

  it('config_json 含敏感键被拒绝', () => {
    const error = captureError(() =>
      validateChannelPayload({
        ...validWebhook,
        configJson: { url: 'https://alert.example.com/hook', accessToken: 'plain-token' },
      }),
    );
    expect(error?.errorCode).toBe('OPS-4001');
  });

  it('嵌套敏感键同样被拒绝', () => {
    expect(captureError(() => assertNoSensitiveConfig({ headers: { Authorization: 'Bearer x' } })))
      .not.toBeNull();
  });

  it('webhook 缺少 URL 被拒绝', () => {
    expect(captureError(() => validateChannelConfig('webhook', {}))?.errorCode).toBe('OPS-4001');
    expect(
      captureError(() => validateChannelConfig('webhook', { url: 'ftp://alert.local' }))?.errorCode,
    ).toBe('OPS-4001');
  });

  it('钉钉渠道要求 webhookUrl', () => {
    expect(() =>
      validateChannelConfig('dingtalk', { webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=x' }),
    ).not.toThrow();
    expect(captureError(() => validateChannelConfig('dingtalk', {}))?.errorCode).toBe('OPS-4001');
  });

  it('邮件渠道要求收件人', () => {
    expect(() => validateChannelConfig('email', { to: 'ops@example.com' })).not.toThrow();
    expect(captureError(() => validateChannelConfig('email', {}))?.errorCode).toBe('OPS-4001');
  });

  it('非法渠道类型与状态被拒绝', () => {
    expect(captureError(() => validateChannelPayload({ ...validWebhook, channelType: 'sms' })))
      .not.toBeNull();
    expect(captureError(() => validateChannelPayload({ ...validWebhook, status: 5 })))
      .not.toBeNull();
  });
});
