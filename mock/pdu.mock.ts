import type { Request, Response } from 'express';
import { devices } from './device.mock';
import { deviceTemplates } from './deviceTemplate.mock';
import { cabinets } from './cabinet.mock';

const now = () => new Date().toISOString();

const pduTemplateOf = (templateId: string) =>
    deviceTemplates.find((t) => t.id === templateId);

const isPduDevice = (device: IDC.Device) =>
    pduTemplateOf(device.templateId)?.category === 'pdu';

const pduDevices = () => devices.filter(isPduDevice);

const defaultTemplateId = (maxLoad?: number) =>
    (maxLoad || 0) >= 4000 ? 'tpl-pdu-schneider-ap8941' : 'tpl-pdu-apc-ap7921';

const uHeightOf = (templateId: string) =>
    pduTemplateOf(templateId)?.uHeight || 2;

const hasUConflict = (
    cabinetId: string,
    startU: number,
    endU: number,
    excludeId?: string,
) =>
    devices.some(
        (d) =>
            d.id !== excludeId &&
            d.cabinetId === cabinetId &&
            d.startU <= endU &&
            d.endU >= startU,
    );

export default {
    // 获取PDU设备列表（数据来自统一设备台账）
    'GET /api/pdu/devices': (req: Request, res: Response) => {
        const { cabinetId, powerPath } = req.query;

        let filteredDevices = pduDevices();

        if (cabinetId) {
            filteredDevices = filteredDevices.filter((d) => d.cabinetId === cabinetId);
        }

        if (powerPath) {
            filteredDevices = filteredDevices.filter(
                (d) => d.pduData?.powerPath === powerPath,
            );
        }

        res.json({
            success: true,
            data: filteredDevices,
            total: filteredDevices.length,
        });
    },

    // 获取PDU设备详情
    'GET /api/pdu/devices/:id': (req: Request, res: Response) => {
        const { id } = req.params;
        const device = pduDevices().find((d) => d.id === id);

        if (device) {
            res.json({
                success: true,
                data: device,
            });
        } else {
            res.status(404).json({
                success: false,
                message: 'PDU设备不存在',
            });
        }
    },

    // 获取PDU设备模板（从统一模板库按 pdu 类别过滤）
    'GET /api/pdu/templates': (_req: Request, res: Response) => {
        const templates = deviceTemplates
            .filter((t) => t.category === 'pdu')
            .map((t) => ({
                id: t.id,
                category: 'pdu',
                brand: t.brand,
                model: t.model,
                uHeight: t.uHeight,
                specs: t.specs,
            }));

        res.json({
            success: true,
            data: templates,
            total: templates.length,
        });
    },

    // 创建PDU设备（写入统一设备台账）
    'POST /api/pdu/devices': (req: Request, res: Response) => {
        const body = req.body || {};

        // 校验机柜引用，避免PDU指向不存在的机柜
        const cabinet = cabinets.find((c) => c.id === body.cabinetId);
        if (body.cabinetId && !cabinet) {
            res.json({ success: false, errorMessage: '所属机柜不存在' });
            return;
        }
        if (!cabinet) {
            res.json({ success: false, errorMessage: '请选择所属机柜' });
            return;
        }

        const templateId: string =
            body.templateId || defaultTemplateId(body.pduData?.maxLoad);
        const template = pduTemplateOf(templateId);
        if (!template || template.category !== 'pdu') {
            res.json({ success: false, errorMessage: 'PDU模板不存在' });
            return;
        }

        const startU = Number(body.startU || 1);
        const endU = Number(body.endU || startU + template.uHeight - 1);
        if (startU < 1 || endU > cabinet.uHeight || endU < startU) {
            res.json({ success: false, errorMessage: 'U位超出机柜范围' });
            return;
        }
        if (hasUConflict(cabinet.id, startU, endU)) {
            res.json({ success: false, errorMessage: 'U位与已上架设备冲突' });
            return;
        }

        const newDevice: IDC.Device = {
            id: `pdu-${Date.now()}`,
            templateId,
            cabinetId: cabinet.id,
            assetCode: body.assetCode || `PDU-${Date.now()}`,
            name: body.name || 'PDU设备',
            serialNumber: body.serialNumber,
            startU,
            endU,
            managementIp: body.managementIp,
            status: body.status || 'online',
            purchaseDate: body.purchaseDate,
            warrantyExpiry: body.warrantyExpiry,
            vendor: body.vendor,
            owner: body.owner,
            department: body.department,
            isMounted: true,
            pduData: {
                powerPath: body.pduData?.powerPath || 'A',
                inputVoltage: body.pduData?.inputVoltage ?? 220,
                outputPorts: body.pduData?.outputPorts ?? 16,
                maxLoad: body.pduData?.maxLoad ?? 3000,
                currentLoad: body.pduData?.currentLoad ?? 0,
                brand: body.pduData?.brand || template.brand,
                model: body.pduData?.model || template.model,
            },
            description: body.description,
            createdAt: now(),
            updatedAt: now(),
        };

        devices.push(newDevice);

        res.json({
            success: true,
            data: newDevice,
        });
    },

    // 更新PDU设备
    'PUT /api/pdu/devices/:id': (req: Request, res: Response) => {
        const { id } = req.params;
        const device = devices.find((d) => d.id === id && isPduDevice(d));

        if (!device) {
            res.status(404).json({
                success: false,
                message: 'PDU设备不存在',
            });
            return;
        }

        const body = req.body || {};
        const cabinetId = body.cabinetId || device.cabinetId;
        const cabinet = cabinets.find((c) => c.id === cabinetId);
        if (!cabinet) {
            res.json({ success: false, errorMessage: '所属机柜不存在' });
            return;
        }

        const templateId = body.templateId || device.templateId;
        const template = pduTemplateOf(templateId);
        if (!template || template.category !== 'pdu') {
            res.json({ success: false, errorMessage: 'PDU模板不存在' });
            return;
        }

        const startU = Number(body.startU ?? device.startU);
        const endU = Number(
            body.endU ??
                (body.startU !== undefined || body.templateId
                    ? startU + template.uHeight - 1
                    : device.endU),
        );
        if (startU < 1 || endU > cabinet.uHeight || endU < startU) {
            res.json({ success: false, errorMessage: 'U位超出机柜范围' });
            return;
        }
        if (hasUConflict(cabinetId, startU, endU, device.id)) {
            res.json({ success: false, errorMessage: 'U位与已上架设备冲突' });
            return;
        }

        Object.assign(device, {
            ...body,
            templateId,
            cabinetId,
            startU,
            endU,
            pduData: {
                ...device.pduData,
                ...(body.pduData || {}),
            },
            updatedAt: now(),
        });

        res.json({
            success: true,
            data: device,
        });
    },

    // 删除PDU设备（从统一设备台账移除）
    'DELETE /api/pdu/devices/:id': (req: Request, res: Response) => {
        const { id } = req.params;
        const index = devices.findIndex((d) => d.id === id && isPduDevice(d));

        if (index !== -1) {
            devices.splice(index, 1);
            res.json({
                success: true,
                message: 'PDU设备已删除',
            });
        } else {
            res.status(404).json({
                success: false,
                message: 'PDU设备不存在',
            });
        }
    },
};
