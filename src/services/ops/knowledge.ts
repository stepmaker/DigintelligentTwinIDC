import { opsRequest } from './client';

export interface OpsKnowledge {
  id: number;
  knowledgeNo: string;
  knowledgeType: 'sop' | 'case' | 'fault_tree' | 'config' | 'manual';
  title: string;
  sceneCode?: string | null;
  assetId?: string | null;
  keyword?: string | null;
  content: string;
  source: 'manual' | 'import' | 'ticket' | 'ai';
  status: 'draft' | 'published' | 'archived';
  version: number;
  updateTime: string;
}

export function getKnowledgeList(params?: { page?: number; pageSize?: number; keyword?: string; knowledgeType?: string; sceneCode?: string; status?: string }) {
  return opsRequest<{ list: OpsKnowledge[]; total: number }>('/knowledge', { params });
}

export function createKnowledge(data: Partial<OpsKnowledge>) {
  return opsRequest<{ id: number }>('/knowledge', { method: 'POST', data });
}

export function updateKnowledge(id: number, data: Partial<OpsKnowledge>) {
  return opsRequest<{ id: number }>(`/knowledge/${id}`, { method: 'PUT', data });
}

export function deleteKnowledge(id: number) {
  return opsRequest<{ id: number }>(`/knowledge/${id}`, { method: 'DELETE' });
}
