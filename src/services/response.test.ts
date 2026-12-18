import { describe, expect, it } from 'vitest';
import {
  ApiError,
  requestEnvelope,
  toApiError,
  unwrapEnvelope,
} from './response';

describe('统一响应契约（P2-2）', () => {
  it('success=true 时返回 data', () => {
    expect(
      unwrapEnvelope({ success: true, data: { id: 1 }, traceId: 't-1' }),
    ).toEqual({ id: 1 });
  });

  it('success=false 时抛出携带错误码与 traceId 的 ApiError', () => {
    try {
      unwrapEnvelope({
        success: false,
        data: null,
        errorCode: 'PWR-4030',
        errorMessage: '申请未审批通过',
        traceId: 't-2',
      });
      throw new Error('应当抛出');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.message).toBe('申请未审批通过');
      expect(apiError.errorCode).toBe('PWR-4030');
      expect(apiError.traceId).toBe('t-2');
    }
  });

  it('将 axios 异常转换为 ApiError', () => {
    const apiError = toApiError({
      message: 'Request failed with status code 500',
      response: {
        data: {
          errorCode: 'OPS-5000',
          errorMessage: '服务端异常',
          traceId: 't-3',
        },
      },
    });
    expect(apiError).toBeInstanceOf(ApiError);
    expect(apiError.message).toBe('服务端异常');
    expect(apiError.errorCode).toBe('OPS-5000');
    expect(apiError.traceId).toBe('t-3');
  });

  it('requestEnvelope 透传发送函数并解包', async () => {
    await expect(
      requestEnvelope(async () => ({ success: true, data: 42 })),
    ).resolves.toBe(42);

    await expect(
      requestEnvelope(async () => {
        throw new Error('网络中断');
      }),
    ).rejects.toThrow('网络中断');
  });
});
