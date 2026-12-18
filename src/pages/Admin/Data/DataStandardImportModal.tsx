import {
  Alert,
  Modal,
  Radio,
  Space,
  Table,
  Tag,
  Upload,
  message,
} from 'antd';
import type { TableColumnsType, UploadProps } from 'antd';
import { FileUp, Inbox } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getDataStandardDomainLabel,
  importDataStandards,
  parseStandardFile,
} from '@/services/admin';
import type {
  DataStandardDomain,
  DataStandardType,
  ImportSummary,
  ParsedStandardRow,
} from '@/services/admin';

interface Props {
  open: boolean;
  defaultDomain: DataStandardDomain;
  onCancel: () => void;
  onSuccess: (summary: ImportSummary, domain?: DataStandardDomain) => void;
}

const TYPE_LABELS: Record<DataStandardType, string> = {
  string: '文本',
  number: '数值',
  enum: '枚举',
  boolean: '布尔',
  date: '日期',
};

const DataStandardImportModal: React.FC<Props> = ({
  open,
  defaultDomain,
  onCancel,
  onSuccess,
}) => {
  const [filename, setFilename] = useState('');
  const [rows, setRows] = useState<ParsedStandardRow[]>([]);
  const [mode, setMode] = useState<'append' | 'overwrite'>('append');

  const validRows = useMemo(() => rows.filter((row) => row.input), [rows]);
  const errorRows = useMemo(() => rows.filter((row) => row.errors.length > 0), [rows]);

  const reset = () => {
    setFilename('');
    setRows([]);
    setMode('append');
  };

  const handleFile: UploadProps['beforeUpload'] = async (file) => {
    try {
      const text = await file.text();
      const parsed = parseStandardFile(text, file.name);
      if (!parsed.length) {
        message.warning('文件中没有可导入的数据行');
        return false;
      }
      setFilename(file.name);
      setRows(parsed);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '文件解析失败');
      reset();
    }
    return false;
  };

  const handleImport = () => {
    const inputs = validRows.flatMap((row) => (row.input ? [row.input] : []));
    if (!inputs.length) {
      message.warning('没有通过校验的数据行');
      return;
    }
    const summary = importDataStandards(inputs, mode);
    onSuccess(summary, inputs[0]?.domain ?? defaultDomain);
    reset();
    onCancel();
  };

  const columns: TableColumnsType<ParsedStandardRow> = [
    {
      title: '行号',
      dataIndex: 'row',
      width: 64,
    },
    {
      title: '数据域',
      width: 80,
      render: (_, record) =>
        record.input ? getDataStandardDomainLabel(record.input.domain) : '—',
    },
    {
      title: '标准编码',
      width: 170,
      render: (_, record) => record.input?.code || '—',
    },
    {
      title: '标准名称',
      width: 140,
      render: (_, record) => record.input?.name || '—',
    },
    {
      title: '分类',
      width: 110,
      render: (_, record) => record.input?.category || '—',
    },
    {
      title: '类型',
      width: 80,
      render: (_, record) =>
        record.input ? TYPE_LABELS[record.input.dataType] : '—',
    },
    {
      title: '校验结果',
      render: (_, record) =>
        record.errors.length === 0 ? (
          <Tag color="success">通过</Tag>
        ) : (
          <Space direction="vertical" size={2}>
            {record.errors.map((error) => (
              <Tag color="error" key={error}>
                {error}
              </Tag>
            ))}
          </Space>
        ),
    },
  ];

  return (
    <Modal
      title="导入数据标准"
      open={open}
      width={980}
      onCancel={() => {
        reset();
        onCancel();
      }}
      onOk={handleImport}
      okText={`导入 ${validRows.length} 条`}
      okButtonProps={{ disabled: validRows.length === 0 }}
      destroyOnClose
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          message="支持 CSV / JSON 文件"
          description="CSV 首行为表头，可使用「导出 / 模板 → 下载导入模板」获取标准模板；同域同编码的标准按导入模式处理。"
        />

        <Upload.Dragger
          accept=".csv,.json,application/json,text/csv"
          beforeUpload={handleFile}
          showUploadList={false}
          maxCount={1}
        >
          <p style={{ marginBottom: 8 }}>
            <FileUp size={28} style={{ color: '#1677ff' }} />
          </p>
          <p style={{ marginBottom: 4 }}>点击或拖拽文件到此处</p>
          <p style={{ color: 'rgba(0,0,0,0.45)', marginBottom: 0 }}>
            已选择：{filename || '尚未选择文件'}
          </p>
        </Upload.Dragger>

        <Radio.Group value={mode} onChange={(event) => setMode(event.target.value)}>
          <Radio value="append">追加导入（同域同编码已存在时跳过）</Radio>
          <Radio value="overwrite">覆盖导入（同域同编码按文件内容更新）</Radio>
        </Radio.Group>

        {rows.length > 0 && (
          <>
            <Space wrap>
              <Tag color="success">通过 {validRows.length} 行</Tag>
              <Tag color={errorRows.length ? 'error' : 'default'}>
                校验未通过 {errorRows.length} 行
              </Tag>
              <Tag>共 {rows.length} 行</Tag>
            </Space>
            <Table<ParsedStandardRow>
              size="small"
              rowKey="row"
              dataSource={rows}
              columns={columns}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              scroll={{ y: 320, x: 900 }}
              locale={{
                emptyText: (
                  <Space direction="vertical">
                    <Inbox size={24} />
                    暂无数据
                  </Space>
                ),
              }}
            />
          </>
        )}

        {rows.length === 0 && (
          <div style={{ color: 'rgba(0,0,0,0.45)' }}>
            选择文件后将在下方展示逐行校验结果，校验通过的数据才会写入。
          </div>
        )}
      </Space>
    </Modal>
  );
};

export default DataStandardImportModal;
