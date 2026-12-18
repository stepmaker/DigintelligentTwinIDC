/**
 * T2 技术准入前端 API 封装
 */
import { techRequest } from './client';
import type {
  TechAdmission,
  TechAdmissionCreate,
  TechAdmissionListQuery,
  TechAdmissionPage,
  TechAdmissionReview,
} from './types';

export async function fetchAdmissions(
  params: TechAdmissionListQuery = {},
): Promise<TechAdmissionPage> {
  return techRequest<TechAdmissionPage>('/admissions', { params });
}

export async function fetchAdmission(applyNo: string): Promise<TechAdmission> {
  return techRequest<TechAdmission>(`/admissions/${encodeURIComponent(applyNo)}`);
}

export async function createAdmission(
  payload: TechAdmissionCreate,
): Promise<TechAdmission> {
  return techRequest<TechAdmission>('/admissions', {
    method: 'POST',
    data: payload,
  });
}

export async function submitAdmission(applyNo: string): Promise<TechAdmission> {
  return techRequest<TechAdmission>(`/admissions/${encodeURIComponent(applyNo)}/submit`, {
    method: 'POST',
  });
}

export async function reviewAdmission(
  applyNo: string,
  payload: TechAdmissionReview,
): Promise<TechAdmission> {
  return techRequest<TechAdmission>(`/admissions/${encodeURIComponent(applyNo)}/review`, {
    method: 'POST',
    data: payload,
  });
}
