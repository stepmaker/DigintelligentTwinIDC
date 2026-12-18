import { Tooltip } from 'antd';
import { computePriority, priorityColor } from '@/services/workorder/types';
import type { TicketPriority } from '@/services/workorder/types';

interface Props {
  value?: TicketPriority;
  onChange?: (value: TicketPriority) => void;
  disabled?: boolean;
}

const LEVELS: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

/**
 * 影响度 × 紧急度 4×4 矩阵
 * 点击格子自动用 computePriority 算出 priority (1-5)
 */
const PriorityMatrix: React.FC<Props> = ({ value, onChange, disabled }) => {
  const impact = value?.impact ?? 3;
  const urgency = value?.urgency ?? 3;

  const handleClick = (row: 1 | 2 | 3 | 4, col: 1 | 2 | 3 | 4) => {
    if (disabled) return;
    onChange?.({
      impact: row,
      urgency: col,
      priority: computePriority(row, col),
    });
  };

  return (
    <div style={{ display: 'inline-block' }}>
      <div style={{ display: 'flex', marginBottom: 6, paddingLeft: 64 }}>
        {LEVELS.map((u) => (
          <div
            key={u}
            style={{
              width: 56,
              textAlign: 'center',
              fontSize: 12,
              color: 'rgba(0,0,0,0.45)',
            }}
          >
            紧急{u}
          </div>
        ))}
      </div>

      {LEVELS.map((row) => (
        <div key={row} style={{ display: 'flex', alignItems: 'center' }}>
          <div
            style={{
              width: 64,
              fontSize: 12,
              color: 'rgba(0,0,0,0.45)',
            }}
          >
            影响{row}
          </div>
          {LEVELS.map((col) => {
            const p = computePriority(row, col);
            const selected = impact === row && urgency === col;
            return (
              <Tooltip
                key={col}
                title={`影响 ${row} × 紧急 ${col} → 优先级 P${p}`}
              >
                <button
                  type="button"
                  aria-label={`影响 ${row} × 紧急 ${col}，优先级 P${p}`}
                  onClick={() => handleClick(row, col)}
                  disabled={disabled}
                  style={{
                    width: 56,
                    height: 44,
                    margin: 2,
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    borderRadius: 6,
                    border: selected
                      ? '2px solid #1677ff'
                      : '1px solid rgba(5,5,5,0.06)',
                    background: `${priorityColor(p)}${selected ? '33' : '18'}`,
                    color: priorityColor(p),
                    fontWeight: 600,
                    transition: 'all 0.15s',
                  }}
                >
                  P{p}
                </button>
              </Tooltip>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export default PriorityMatrix;
