import type { Request, Response } from 'express';
import { cabinets } from './cabinet.mock';
import { datacenters } from './datacenter.mock';

const waitTime = (time: number = 100) => {
    return new Promise((resolve) => {
        setTimeout(() => {
            resolve(true);
        }, time);
    });
};

// 生成随机温度数据（无真实传感器时模拟采样波动，资源口径仍取自机柜主数据）
const generateTemperature = (base: number = 24, variance: number = 4) => {
    return Math.round((base + (Math.random() - 0.5) * variance * 2) * 10) / 10;
};

// 生成随机湿度数据
const generateHumidity = (base: number = 45, variance: number = 10) => {
    return Math.round((base + (Math.random() - 0.5) * variance * 2) * 10) / 10;
};

const round = (value: number, digits: number = 2) => {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
};

const datacenterNameOf = (datacenterId?: string) =>
    datacenters.find((d) => d.id === datacenterId)?.name || '';

const cabinetsOf = (datacenterId?: string) =>
    datacenterId ? cabinets.filter((c) => c.datacenterId === datacenterId) : cabinets;

/** 机柜环境摘要按机柜主数据逐台生成，名称与归属机房始终与资源管理一致 */
const buildCabinetEnvironments = (): IDC.CabinetEnvironment[] =>
    cabinets.map((cabinet) => {
        const avgTemp = generateTemperature(24);
        const maxTemp = avgTemp + Math.random() * 3;
        const minTemp = avgTemp - Math.random() * 2;
        const status = avgTemp > 28 ? 'critical' : avgTemp > 26 ? 'warning' : 'normal';

        return {
            cabinetId: cabinet.id,
            cabinetName: cabinet.name,
            datacenterId: cabinet.datacenterId,
            datacenterName: datacenterNameOf(cabinet.datacenterId),
            avgTemperature: round(avgTemp, 1),
            maxTemperature: round(maxTemp, 1),
            minTemperature: round(minTemp, 1),
            avgHumidity: generateHumidity(),
            status,
        };
    });

/** 按当前机柜功率估算 PUE：IT 功率 + 制冷功率 + 固定损耗 */
const estimatePue = (itPower: number) => {
    if (itPower <= 0) return 1;
    const coolingPower = itPower * 0.35;
    const overhead = 20;
    return round((itPower + coolingPower + overhead) / itPower, 2);
};

// Mock 环境监控数据
export default {
    // 获取所有机柜环境数据
    'GET /api/idc/environment/cabinets': async (_req: Request, res: Response) => {
        await waitTime(300);
        res.json({ success: true, data: buildCabinetEnvironments() });
    },

    // 获取单个机柜传感器详细数据
    'GET /api/idc/environment/cabinet/:cabinetId': async (req: Request, res: Response) => {
        await waitTime(200);
        const { cabinetId } = req.params;
        const cabinet = cabinets.find((c) => c.id === cabinetId);

        const sensors: IDC.EnvironmentSensor[] = [
            {
                id: `sensor-${cabinetId}-front`,
                cabinetId,
                cabinetName: cabinet?.name || '未知机柜',
                position: 'front',
                temperature: generateTemperature(23),
                humidity: generateHumidity(45),
                lastUpdated: new Date().toISOString(),
            },
            {
                id: `sensor-${cabinetId}-rear`,
                cabinetId,
                cabinetName: cabinet?.name || '未知机柜',
                position: 'rear',
                temperature: generateTemperature(28),
                humidity: generateHumidity(40),
                lastUpdated: new Date().toISOString(),
            },
            {
                id: `sensor-${cabinetId}-top`,
                cabinetId,
                cabinetName: cabinet?.name || '未知机柜',
                position: 'top',
                temperature: generateTemperature(26),
                humidity: generateHumidity(42),
                lastUpdated: new Date().toISOString(),
            },
        ];

        res.json({ success: true, data: sensors });
    },

    // 获取温度趋势数据
    'GET /api/idc/environment/temperature-trend': async (req: Request, res: Response) => {
        await waitTime(300);
        const { hours = 24 } = req.query;

        const data: IDC.TemperatureTrend[] = [];
        const now = new Date();

        for (let i = Number(hours); i >= 0; i--) {
            const timestamp = new Date(now.getTime() - i * 60 * 60 * 1000);
            // 模拟日间温度稍高
            const hour = timestamp.getHours();
            const baseTemp = hour >= 9 && hour <= 18 ? 25 : 23;

            data.push({
                timestamp: timestamp.toISOString(),
                avgTemperature: generateTemperature(baseTemp, 2),
                maxTemperature: generateTemperature(baseTemp + 3, 2),
                minTemperature: generateTemperature(baseTemp - 2, 1),
            });
        }

        res.json({ success: true, data });
    },

    // 获取PUE趋势数据
    'GET /api/idc/environment/pue-trend': async (req: Request, res: Response) => {
        await waitTime(300);
        const { days = 30, datacenterId } = req.query;

        const dcId = (datacenterId as string) || datacenters[0]?.id || '';
        const dcCabinets = cabinetsOf(dcId);
        const dcName = datacenterNameOf(dcId) || '未知数据中心';
        const itPower = round(
            dcCabinets.reduce((sum, c) => sum + c.currentPower, 0) / 1000,
            1,
        );

        const data: IDC.PueData[] = [];
        for (let i = Number(days); i >= 0; i--) {
            const date = new Date();
            date.setDate(date.getDate() - i);
            const dailyItPower = round(itPower * (0.9 + Math.random() * 0.2), 1);
            const coolingPower = round(dailyItPower * (0.3 + Math.random() * 0.2), 1);
            const totalPower = round(dailyItPower + coolingPower + 20 + Math.random() * 10, 1);

            data.push({
                datacenterId: dcId,
                datacenterName: dcName,
                date: date.toISOString().split('T')[0],
                pue: dailyItPower > 0 ? round(totalPower / dailyItPower, 2) : 1,
                itPower: dailyItPower,
                totalPower,
                coolingPower,
            });
        }

        res.json({ success: true, data });
    },

    // 获取能耗统计
    'GET /api/idc/environment/energy-stats': async (_req: Request, res: Response) => {
        await waitTime(200);

        // 按当前机柜功率折算 24 小时能耗与碳排放，避免固定演示值
        const totalPowerKw = cabinets.reduce((sum, c) => sum + c.currentPower, 0) / 1000;
        const totalEnergy = round(totalPowerKw * 24, 1);

        const stats: IDC.EnergyStats = {
            totalEnergy, // kWh
            totalCost: round(totalEnergy * 0.7, 2), // 元，按 0.7 元/kWh
            avgPue: estimatePue(totalPowerKw),
            carbonEmission: round(totalEnergy * 0.5703, 2), // kg CO2，按火电排放因子
            comparedLastMonth: 0, // 无历史同期数据，不伪造环比
        };

        res.json({ success: true, data: stats });
    },

    // 获取机柜能耗数据
    'GET /api/idc/environment/power': async (req: Request, res: Response) => {
        await waitTime(300);
        const { cabinetId } = req.query;

        // 机柜功率与机房名称取自资源主数据，瞬时值在额定功率附近小幅波动
        const data: IDC.PowerConsumption[] = cabinets
            .filter((c) => !cabinetId || c.id === cabinetId)
            .map((cabinet) => {
                const activePower = round(
                    (cabinet.currentPower / 1000) * (0.9 + Math.random() * 0.2),
                    2,
                );
                const powerFactor = 0.9;

                return {
                    id: `power-${cabinet.id}`,
                    cabinetId: cabinet.id,
                    cabinetName: cabinet.name,
                    datacenterId: cabinet.datacenterId,
                    datacenterName: datacenterNameOf(cabinet.datacenterId),
                    timestamp: new Date().toISOString(),
                    activePower,
                    apparentPower: round(activePower / powerFactor, 2),
                    powerFactor,
                    energy: round(activePower * 24, 1),
                    current: round((activePower * 1000) / 220, 1),
                    voltage: 220,
                };
            });

        res.json({ success: true, data });
    },

    // 获取环境监控概览
    'GET /api/idc/environment/overview': async (_req: Request, res: Response) => {
        await waitTime(200);

        const environments = buildCabinetEnvironments();
        const totalCabinets = environments.length;
        const normalCabinets = environments.filter((e) => e.status === 'normal').length;
        const warningCabinets = environments.filter((e) => e.status === 'warning').length;
        const criticalCabinets = environments.filter((e) => e.status === 'critical').length;
        const hottest = environments.reduce<IDC.CabinetEnvironment | null>(
            (max, item) => (!max || item.maxTemperature > max.maxTemperature ? item : max),
            null,
        );
        const totalPower = round(
            cabinets.reduce((sum, c) => sum + c.currentPower, 0) / 1000,
            1,
        );

        const overview = {
            totalCabinets,
            normalCabinets,
            warningCabinets,
            criticalCabinets,
            avgTemperature:
                totalCabinets > 0
                    ? round(
                          environments.reduce((sum, e) => sum + e.avgTemperature, 0) /
                              totalCabinets,
                          1,
                      )
                    : 0,
            avgHumidity:
                totalCabinets > 0
                    ? round(
                          environments.reduce((sum, e) => sum + e.avgHumidity, 0) /
                              totalCabinets,
                          1,
                      )
                    : 0,
            maxTemperature: hottest?.maxTemperature || 0,
            maxTemperatureCabinet: hottest?.cabinetName || '-',
            minTemperature:
                environments.length > 0
                    ? round(
                          Math.min(...environments.map((e) => e.minTemperature)),
                          1,
                      )
                    : 0,
            totalPower, // kW
            avgPue: estimatePue(totalPower),
        };

        res.json({ success: true, data: overview });
    },
};
