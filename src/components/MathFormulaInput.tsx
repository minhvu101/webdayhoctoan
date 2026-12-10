import React, { useMemo, useRef, useState } from 'react';
import { Calculator, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { MathText } from './MathText.tsx';

interface StudentFormulaBtn {
  preview: string;
  template: string;
  label: string;
}

const QUICK_STUDENT_FORMULAS: StudentFormulaBtn[] = [
  { preview: '$\\frac{a}{b}$', template: '\\frac{§}{}', label: 'Phân số (a/b)' },
  { preview: '$\\sqrt{x}$', template: '\\sqrt{§}', label: 'Căn bậc 2 (√)' },
  { preview: '$\\sqrt[3]{x}$', template: '\\sqrt[3]{§}', label: 'Căn bậc 3 (∛)' },
  { preview: '$x^{2}$', template: '^{2}§', label: 'Bình phương (²)' },
  { preview: '$x^{n}$', template: '^{§}', label: 'Số mũ / Lũy thừa' },
  { preview: '$\\pi$', template: '\\pi§', label: 'Số Pi (π)' },
  { preview: '$-\\infty$', template: '-\\infty§', label: 'Âm vô cực (-∞)' },
  { preview: '$+\\infty$', template: '+\\infty§', label: 'Dương vô cực (+∞)' },
  { preview: '$\\pm$', template: '\\pm §', label: 'Cộng trừ (±)' },
  { preview: '$\\le$', template: '\\le §', label: 'Nhỏ hơn hoặc bằng (≤)' },
  { preview: '$\\ge$', template: '\\ge §', label: 'Lớn hơn hoặc bằng (≥)' },
  { preview: '$;$', template: '; §', label: 'Ngăn cách nhiều đáp số (;)' },
];

const EXTRA_STUDENT_FORMULAS: StudentFormulaBtn[] = [
  { preview: '$e$', template: 'e§', label: 'Hằng số Euler (e)' },
  { preview: '$\\ln x$', template: '\\ln(§)', label: 'Logarit tự nhiên (ln)' },
  { preview: '$\\log_{a} b$', template: '\\log_{§}{}', label: 'Logarit cơ số a' },
  { preview: '$\\sin$', template: '\\sin(§)', label: 'Hàm sin' },
  { preview: '$\\cos$', template: '\\cos(§)', label: 'Hàm cos' },
  { preview: '$\\tan$', template: '\\tan(§)', label: 'Hàm tan' },
  { preview: '$|x|$', template: '\\left|§\\right|', label: 'Giá trị tuyệt đối' },
  { preview: '$(a; b)$', template: '(§; )', label: 'Khoảng (a; b)' },
  { preview: '$[a; b]$', template: '[§; ]', label: 'Đoạn [a; b]' },
  { preview: '$\\cup$', template: ' \\cup §', label: 'Hợp tập hợp (∪)' },
  { preview: '$\\varnothing$', template: '\\varnothing§', label: 'Tập rỗng (∅)' },
  { preview: '$^{\\circ}$', template: '^{\\circ}§', label: 'Ký hiệu độ (°)' },
  { preview: '$C_{n}^{k}$', template: 'C_{§}^{}', label: 'Tổ hợp C_n^k' },
  { preview: '$\\frac{\\pi}{2}$', template: '\\frac{\\pi}{2}§', label: 'Phân số π/2' },
];

function insertFormulaAtCursor(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  currentValue: string,
  templateWithMarker: string
): { nextValue: string; caretPos: number } {
  const markerIndex = templateWithMarker.indexOf('§');
  const cleanTemplate = templateWithMarker.replace('§', '');
  const caretOffset = markerIndex >= 0 ? markerIndex : cleanTemplate.length;

  const start = el && typeof el.selectionStart === 'number' ? el.selectionStart : currentValue.length;
  const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : currentValue.length;

  const nextValue = currentValue.slice(0, start) + cleanTemplate + currentValue.slice(end);
  return {
    nextValue,
    caretPos: start + caretOffset,
  };
}

function formatLiveMathPreview(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/\$/.test(s)) return s;
  // Convert pure expression / multi-value math answer into crisp KaTeX display
  return `$${s}$`;
}

interface MathFormulaInputProps {
  value: string;
  onChange: (nextVal: string) => void;
  disabled?: boolean;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  label?: string;
  statusState?: 'correct' | 'wrong' | 'neutral';
  inputClassName?: string;
  compact?: boolean;
}

export const MathFormulaInput: React.FC<MathFormulaInputProps> = ({
  value,
  onChange,
  disabled = false,
  multiline = false,
  rows = 3,
  placeholder = 'Nhập đáp án (VD: 12 ; -2,5 ; \\frac{3}{4} ; 2\\sqrt{3})...',
  label,
  statusState = 'neutral',
  inputClassName = '',
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showMore, setShowMore] = useState(false);

  const previewText = useMemo(() => formatLiveMathPreview(value), [value]);

  const handleInsert = (templateWithMarker: string) => {
    if (disabled) return;
    const el = multiline ? textareaRef.current : inputRef.current;
    const { nextValue, caretPos } = insertFormulaAtCursor(el, value, templateWithMarker);
    onChange(nextValue);

    requestAnimationFrame(() => {
      const target = multiline ? textareaRef.current : inputRef.current;
      if (target) {
        target.focus();
        target.setSelectionRange(caretPos, caretPos);
      }
    });
  };

  const borderClass =
    statusState === 'correct'
      ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
      : statusState === 'wrong'
        ? 'border-rose-400 bg-rose-50 text-rose-900'
        : 'border-slate-300 bg-white text-slate-900 focus:border-teal-600';

  return (
    <div className="space-y-2">
      {label && (
        <div className="text-xs font-bold text-slate-800">{label}</div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        {multiline ? (
          <textarea
            ref={textareaRef}
            rows={rows}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={`w-full rounded-xl border px-3.5 py-2.5 text-sm font-medium focus:outline-none disabled:bg-slate-100 ${borderClass} ${inputClassName}`}
          />
        ) : (
          <input
            ref={inputRef}
            type="text"
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={`w-full sm:w-80 rounded-xl border px-3.5 py-2 text-sm font-bold focus:outline-none disabled:bg-slate-100 ${borderClass} ${inputClassName}`}
          />
        )}

        {/* Live KaTeX Preview Badge */}
        {previewText && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-sm text-teal-950">
            <span className="text-[11px] font-semibold text-teal-700 shrink-0">Hiển thị:</span>
            <MathText text={previewText} className="inline font-semibold" />
          </div>
        )}

        {!disabled && value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange('')}
            title="Xóa đáp án đang nhập"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-rose-300 hover:text-rose-700"
          >
            <RotateCcw className="h-3 w-3" />
            Xóa
          </button>
        )}
      </div>

      {/* Student Math Formula Keypad */}
      {!disabled && (
        <div className="rounded-xl border border-teal-200/80 bg-teal-50/45 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-teal-900">
              <Calculator className="h-3.5 w-3.5 text-teal-700" />
              <span>Công thức toán hỗ trợ nhập đáp án:</span>
            </div>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowMore((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50"
            >
              {showMore ? 'Thu gọn' : 'Thêm ký hiệu'}
              {showMore ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_STUDENT_FORMULAS.map((btn) => (
              <button
                key={btn.label}
                type="button"
                title={`${btn.label} — Bấm để chèn`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleInsert(btn.template);
                }}
                className={`inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-900 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-950 shadow-2xs transition-colors ${
                  compact ? 'min-w-[34px] min-h-[30px] px-2 py-0.5 text-xs' : 'min-w-[38px] min-h-[34px] px-2.5 py-1 text-xs'
                }`}
              >
                <MathText text={btn.preview} className="leading-none pointer-events-none" />
              </button>
            ))}
          </div>

          {showMore && (
            <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-teal-100">
              {EXTRA_STUDENT_FORMULAS.map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  title={`${btn.label} — Bấm để chèn`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleInsert(btn.template);
                  }}
                  className="inline-flex items-center justify-center min-w-[36px] min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-900 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-950 shadow-2xs transition-colors text-xs"
                >
                  <MathText text={btn.preview} className="leading-none pointer-events-none" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
