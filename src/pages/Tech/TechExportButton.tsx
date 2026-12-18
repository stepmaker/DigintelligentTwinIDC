/**
 * 技术治理列表 CSV 导出按钮（T4）
 * 仅 tech:export 权限（admin）可见；点击调用后端 /export 下载对应类型 CSV。
 */
import { Button, message } from 'antd';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useAccess } from '@umijs/max';
import { downloadTechExport, type TechExportType } from '@/services/tech/export';

interface TechExportButtonProps {
  type: TechExportType;
  label?: string;
}

export default function TechExportButton({ type, label = '导出 CSV' }: TechExportButtonProps) {
  const access = useAccess();
  const [exporting, setExporting] = useState(false);

  if (!access?.canTechExport) return null;

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadTechExport(type);
      message.success('导出成功');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Button icon={<Download size={16} />} loading={exporting} onClick={handleExport}>
      {label}
    </Button>
  );
}
