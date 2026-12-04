import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FolderCheck,
  Info,
  Layers,
  X,
} from 'lucide-react';

export interface ToastClassification {
  grade?: string;
  chapter?: string;
  category?: string;
  docTypeLabel?: string;
  summaryPath?: string;
}

export interface ToastInput {
  variant?: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description: string;
  classification?: ToastClassification;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: string;
  variant: 'success' | 'info' | 'warning' | 'error';
  durationMs: number;
}

interface ToastContextValue {
  showToast: (toast: ToastInput) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}

const VARIANT_STYLES: Record<
  ToastItem['variant'],
  {
    border: string;
    iconBg: string;
    iconColor: string;
    barColor: string;
  }
> = {
  success: {
    border: 'border-teal-200',
    iconBg: 'bg-teal-50 border-teal-200',
    iconColor: 'text-teal-600',
    barColor: 'bg-gradient-to-r from-teal-500 to-emerald-500',
  },
  info: {
    border: 'border-blue-200',
    iconBg: 'bg-blue-50 border-blue-200',
    iconColor: 'text-blue-600',
    barColor: 'bg-gradient-to-r from-blue-600 to-blue-500',
  },
  warning: {
    border: 'border-amber-200',
    iconBg: 'bg-amber-50 border-amber-200',
    iconColor: 'text-amber-600',
    barColor: 'bg-amber-400',
  },
  error: {
    border: 'border-rose-200',
    iconBg: 'bg-rose-50 border-rose-200',
    iconColor: 'text-rose-600',
    barColor: 'bg-rose-500',
  },
};

const ToastCard: React.FC<{
  item: ToastItem;
  onDismiss: (id: string) => void;
}> = ({ item, onDismiss }) => {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(item.durationMs);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    if (paused) return;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(item.id);
    }, Math.max(400, remainingRef.current));

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [item.id, onDismiss, paused]);

  const style = VARIANT_STYLES[item.variant];

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 24, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, scale: 0.96 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      role="status"
      aria-live="polite"
      className={`pointer-events-auto relative overflow-hidden rounded-2xl border ${style.border} bg-white/95 backdrop-blur-md shadow-xl`}
    >
      {/* Top accent bar */}
      <div className={`h-1 w-full ${style.barColor}`} />

      <div className="p-4 flex items-start gap-3">
        <div
          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${style.iconBg} ${style.iconColor}`}
        >
          {item.variant === 'success' && item.classification ? (
            <FolderCheck className="h-5 w-5" />
          ) : item.variant === 'success' ? (
            <CheckCircle2 className="h-5 w-5" />
          ) : item.variant === 'info' ? (
            <Info className="h-5 w-5" />
          ) : (
            <AlertCircle className="h-5 w-5" />
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-sm font-bold text-slate-900 leading-snug">{item.title}</div>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="Đóng thông báo"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0 -mt-1 -mr-1"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>

          {item.classification && (
            <div className="rounded-xl border border-teal-100 bg-teal-50/70 px-3 py-2 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-900">
                <Layers className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                <span>Cấu trúc đã tự động phân loại:</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {item.classification.grade && (
                  <span className="rounded-md bg-white border border-blue-200 px-2 py-0.5 font-semibold text-blue-800">
                    Toán {item.classification.grade}
                  </span>
                )}
                {item.classification.category && (
                  <span className="rounded-md bg-white border border-teal-200 px-2 py-0.5 font-semibold text-teal-800">
                    {item.classification.category}
                  </span>
                )}
                {item.classification.docTypeLabel && (
                  <span className="rounded-md bg-white border border-amber-200 px-2 py-0.5 font-semibold text-amber-800">
                    {item.classification.docTypeLabel}
                  </span>
                )}
              </div>
              {item.classification.chapter && (
                <div className="text-[11px] font-medium text-slate-700 truncate">
                  Chuyên đề: <span className="text-slate-900 font-semibold">{item.classification.chapter}</span>
                </div>
              )}
            </div>
          )}

          {item.actionLabel && item.onAction && (
            <div className="pt-1 flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  item.onAction?.();
                  onDismiss(item.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 transition-colors shadow-xs"
              >
                {item.actionLabel}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((toast: ToastInput) => {
    const id = `toast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const next: ToastItem = {
      ...toast,
      id,
      variant: toast.variant || 'success',
      durationMs: toast.durationMs ?? 7000,
    };
    setToasts((prev) => [...prev.slice(-3), next]);
    return id;
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div
        aria-label="Thông báo hệ thống"
        className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-[90] flex flex-col gap-3 w-[calc(100vw-2rem)] max-w-md pointer-events-none"
      >
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <ToastCard key={item.id} item={item} onDismiss={dismissToast} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};
