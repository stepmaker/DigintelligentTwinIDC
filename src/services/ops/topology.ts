/**
 * 拓扑查询服务（G6 渲染所需的节点与边）
 */
import { opsRequest } from './client';

export interface TopologyNode {
  id: string;
  label: string;
  type: string;
  status: string;
  managementIp?: string | null;
  datacenterCode?: string | null;
  cabinetCode?: string | null;
  domainCode?: string | null;
}

export interface TopologyLink {
  source: string;
  target: string;
  relType: string;
  linkType: string | null;
  status: string | null;
  key: string;
}

export interface TopologyNodesResult {
  nodes: TopologyNode[];
}

export interface TopologyLinksResult {
  links: TopologyLink[];
}

export function getTopologyNodes(params?: {
  assetId?: string;
  datacenterCode?: string;
}): Promise<TopologyNodesResult> {
  return opsRequest<TopologyNodesResult>('/topology/nodes', { params });
}

export function getTopologyLinks(params?: {
  assetId?: string;
}): Promise<TopologyLinksResult> {
  return opsRequest<TopologyLinksResult>('/topology/links', { params });
}
