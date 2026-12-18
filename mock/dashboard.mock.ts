import type { Request, Response } from 'express';
import { datacenters } from './datacenter.mock';
import { cabinets, computeUsedU } from './cabinet.mock';
import { devices } from './device.mock';
import { deviceTemplates } from './deviceTemplate.mock';
import { connections } from './connection.mock';
import { mockAlerts } from './alert.mock';

const waitTime = (time: number = 100) => {
    return new Promise((resolve) => {
        setTimeout(() => {
            resolve(true);
        }, time);
    });
};

/** 数据中心名下机柜 */
const cabinetsOf = (datacenterId: string) =>
    cabinets.filter((c) => c.datacenterId === datacenterId);

/** 机柜是否已上架设备 */
const isCabinetOccupied = (cabinetId: string) =>
    devices.some((d) => d.cabinetId === cabinetId);

/** 按真实资源数据汇总统计口径，避免展示静态演示值 */
const summarize = () => {
    const usedCabinetCount = cabinets.filter((c) => isCabinetOccupied(c.id)).length;
    const totalU = cabinets.reduce((sum, c) => sum + c.uHeight, 0);
    const usedU = cabinets.reduce((sum, c) => sum + computeUsedU(c.id), 0);
    return {
        datacenterCount: datacenters.length,
        cabinetCount: cabinets.length,
        deviceCount: devices.length,
        connectionCount: connections.length,
        onlineDevices: devices.filter((d) => d.status === 'online').length,
        offlineDevices: devices.filter((d) => d.status === 'offline').length,
        warningDevices: devices.filter((d) => d.status === 'warning').length,
        errorDevices: devices.filter((d) => d.status === 'error').length,
        cabinetUsageRate: cabinets.length
            ? Math.round((usedCabinetCount / cabinets.length) * 100) / 100
            : 0,
        uUsageRate: totalU ? Math.round((usedU / totalU) * 100) / 100 : 0,
    };
};

const categoryLabel: Record<string, { label: string; color: string }> = {
    switch: { label: '交换机', color: '#1890ff' },
    router: { label: '路由器', color: '#13c2c2' },
    server: { label: '服务器', color: '#52c41a' },
    storage: { label: '存储', color: '#faad14' },
    firewall: { label: '防火墙', color: '#f5222d' },
    loadbalancer: { label: '负载均衡', color: '#722ed1' },
    pdu: { label: 'PDU电源', color: '#fa8c16' },
    other: { label: '其他', color: '#8c8c8c' },
};

// Mock 仪表板数据
export default {
    // 获取仪表板统计数据
    'GET /api/idc/dashboard/stats': async (_req: Request, res: Response) => {
        await waitTime(300);

        const stats: IDC.DashboardStats = {
            ...summarize(),
            // 与告警中心共用同一份数据，确认/解决后首页立即同步
            recentAlerts: mockAlerts
                .slice()
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 5),
        };

        res.json({ success: true, data: stats });
    },

    // 获取设备状态趋势
    'GET /api/idc/dashboard/device-trend': async (req: Request, res: Response) => {
        await waitTime(300);
        const { days = 7 } = req.query;

        // 趋势基线取自设备真实状态，避免与设备管理页数量不一致
        const current = summarize();
        const data = Array.from({ length: Number(days) }, (_, i) => {
            const date = new Date();
            date.setDate(date.getDate() - (Number(days) - 1 - i));
            return {
                date: date.toISOString().split('T')[0],
                online: current.onlineDevices,
                offline: current.offlineDevices,
                warning: current.warningDevices,
                error: current.errorDevices,
            };
        });

        res.json({ success: true, data });
    },

    // 获取机柜使用率排行
    'GET /api/idc/dashboard/cabinet-usage-rank': async (req: Request, res: Response) => {
        await waitTime(300);
        const { limit = 10 } = req.query;

        // 使用率按机柜真实 U 位占用计算，名称取自机柜主数据
        const data = cabinets
            .map((cabinet) => ({
                cabinetId: cabinet.id,
                cabinetName: cabinet.name,
                usage:
                    cabinet.uHeight > 0
                        ? Math.round((computeUsedU(cabinet.id) / cabinet.uHeight) * 100) / 100
                        : 0,
            }))
            .sort((a, b) => b.usage - a.usage)
            .slice(0, Number(limit));

        res.json({ success: true, data });
    },

    // 获取设备分类统计
    'GET /api/idc/dashboard/device-category': async (_req: Request, res: Response) => {
        await waitTime(200);

        // 按设备模板的真实分类聚合
        const counts = new Map<string, number>();
        devices.forEach((device) => {
            const category =
                deviceTemplates.find((tpl) => tpl.id === device.templateId)?.category || 'other';
            counts.set(category, (counts.get(category) || 0) + 1);
        });

        const data = Array.from(counts.entries()).map(([category, count]) => ({
            category,
            label: categoryLabel[category]?.label || category,
            count,
            color: categoryLabel[category]?.color || '#8c8c8c',
        }));

        res.json({ success: true, data });
    },

    // 获取数据中心负载
    'GET /api/idc/dashboard/datacenter-load': async (_req: Request, res: Response) => {
        await waitTime(200);

        // 负载按各数据中心真实机柜/设备/功率汇总，机房名称取自主数据
        const data = datacenters.map((datacenter) => {
            const dcCabinets = cabinetsOf(datacenter.id);
            const cabinetIds = new Set(dcCabinets.map((c) => c.id));
            const dcDevices = devices.filter((d) => cabinetIds.has(d.cabinetId));
            const totalU = dcCabinets.reduce((sum, c) => sum + c.uHeight, 0);
            const usedU = dcCabinets.reduce((sum, c) => sum + computeUsedU(c.id), 0);
            const maxPower = dcCabinets.reduce((sum, c) => sum + c.maxPower, 0);
            const currentPower = dcCabinets.reduce((sum, c) => sum + c.currentPower, 0);

            return {
                datacenterId: datacenter.id,
                name: datacenter.name,
                cabinetUsage: totalU ? Math.round((usedU / totalU) * 100) / 100 : 0,
                powerUsage: maxPower ? Math.round((currentPower / maxPower) * 100) / 100 : 0,
                deviceCount: dcDevices.length,
            };
        });

        res.json({ success: true, data });
    },

    // 获取最近操作记录
    'GET /api/idc/dashboard/recent-operations': async (req: Request, res: Response) => {
        await waitTime(200);
        const { limit = 10 } = req.query;

        const data = [
            {
                id: 'op-001',
                type: 'device_mount',
                operator: '钱AI',
                target: 'GPU服务器-C1-1',
                description: '设备上架',
                createdAt: '2024-12-05T10:30:00Z',
            },
            {
                id: 'op-002',
                type: 'port_config',
                operator: '张运维',
                target: '接入交换机-A1-1 GE1/0/24',
                description: 'VLAN配置变更: Access VLAN 100 -> 102',
                createdAt: '2024-12-05T09:15:00Z',
            },
            {
                id: 'op-003',
                type: 'connection_create',
                operator: '张运维',
                target: 'BJ-CAT6A-005',
                description: '创建网络连线',
                createdAt: '2024-12-04T16:20:00Z',
            },
            {
                id: 'op-004',
                type: 'device_update',
                operator: '李运维',
                target: '核心交换机-B1',
                description: '更新设备管理IP',
                createdAt: '2024-12-04T14:00:00Z',
            },
            {
                id: 'op-005',
                type: 'cabinet_create',
                operator: '王运维',
                target: 'C区2排3号',
                description: '新增机柜',
                createdAt: '2024-12-03T11:00:00Z',
            },
        ].slice(0, Number(limit));

        res.json({ success: true, data });
    },

    // 确认告警
    'POST /api/idc/dashboard/alerts/:id/acknowledge': async (req: Request, res: Response) => {
        await waitTime(300);
        const { id } = req.params;

        res.json({
            success: true,
            message: `告警 ${id} 已确认`,
        });
    },

    // 获取拓扑数据
    'GET /api/idc/topology/:datacenterId': async (req: Request, res: Response) => {
        await waitTime(500);
        const { datacenterId } = req.params;

        // 节点取所选机房下的真实设备，连线取设备间真实连接
        const cabinetIds = new Set(cabinetsOf(datacenterId).map((c) => c.id));
        const dcDevices = devices.filter((d) => cabinetIds.has(d.cabinetId));
        const nodes = dcDevices.map((device, index) => ({
            id: device.id,
            label: device.name,
            type:
                deviceTemplates.find((tpl) => tpl.id === device.templateId)?.category ||
                'other',
            status: device.status,
            x: 100 + (index % 4) * 180,
            y: 100 + Math.floor(index / 4) * 150,
        }));

        const deviceIds = new Set(dcDevices.map((d) => d.id));
        const edges = connections
            .filter(
                (c) =>
                    deviceIds.has(c.sourceDeviceId) && deviceIds.has(c.targetDeviceId),
            )
            .map((c) => ({
                source: c.sourceDeviceId,
                target: c.targetDeviceId,
                type: c.connectionType,
            }));

        res.json({
            success: true,
            data: {
                datacenterId,
                nodes,
                edges,
            },
        });
    },
};
