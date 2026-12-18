/**
 * 动环服务（仅保留温湿度/漏水/烟感/门禁等动环点位）
 *
 * 电源、电池、PUE 已迁入一级模块 /power（P1-7），
 * 前端不再调用 /ops/donghuan/power、/batteries、/pue。
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface DonghuanPoint {
  id: number;
  assetId: string;
  assetName: string | null;
  datacenterCode: string | null;
  pointCode: string;
  pointName: string;
  pointType: string;
  unit: string | null;
  valueNum: number | null;
  valueText: string | null;
  collectTime: string | null;
  status: number;
}

export function getDonghuanPoints(params: {
  page?: number;
  pageSize?: number;
  pointType?: string;
  assetId?: string;
  status?: string;
  keyword?: string;
}): Promise<
  OpsPage<DonghuanPoint> & { abnormal: number; pointTypes: string[] }
> {
  return opsRequest<OpsPage<DonghuanPoint> & { abnormal: number; pointTypes: string[] }>(
    '/donghuan/points',
    { params },
  );
}
