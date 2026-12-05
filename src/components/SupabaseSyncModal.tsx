import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Code2,
  Copy,
  Database,
  Loader2,
  Lock,
  RefreshCw,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useToast } from './ToastProvider.tsx';
import type { User } from '../types.ts';

interface SupabaseTableStatus {
  table: string;
  label: string;
  exists: boolean;
  count: number;
  error?: string;
}

interface SupabaseStatusReport {
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  projectHost: string;
  keyMode: 'service_role' | 'publishable' | 'none';
  tables: SupabaseTableStatus[];
  missingTables: string[];
  lastSyncAt: string | null;
  lastSyncDirection: 'push' | 'pull' | 'auto' | null;
  lastSyncError: string | null;
}

interface SupabaseStatusResponse {
  status: SupabaseStatusReport;
  schemaSql: string;
}

interface SupabaseSyncModalProps {
  isOpen: boolean;
  user: User | null;
  onClose: () => void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
}

export const SupabaseSyncModal: React.FC<SupabaseSyncModalProps> = ({
  isOpen,
  user,
  onClose,
  onOpenAuth,
}) => {
  const [status, setStatus] = useState<SupabaseStatusReport | null>(null);
  const [schemaSql, setSchemaSql] = useState('');
  const [loading, setLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [error, setError] = useState('');

  const { showToast } = useToast();
  const isTeacher = user?.role === 'teacher';

  const loadStatus = useCallback(async () => {
    if (!isTeacher) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SupabaseStatusResponse>('/api/supabase/status');
      setStatus(res.status);
      setSchemaSql(res.schemaSql);
      if (!res.status.tablesReady) {
        setShowSql(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kiểm tra kết nối Supabase.');
    } finally {
      setLoading(false);
    }
  }, [isTeacher]);

  useEffect(() => {
    if (!isOpen) return;
    setCopiedSql(false);
    setError('');
    if (isTeacher) {
      void loadStatus();
    }
  }, [isOpen, isTeacher, loadStatus]);

  const handleCopySql = async () => {
    if (!schemaSql) return;
    try {
      await navigator.clipboard.writeText(schemaSql);
      setCopiedSql(true);
      showToast({
        variant: 'success',
        title: 'Đã sao chép mã SQL Supabase',
        description: 'Thầy hãy dán vào SQL Editor trên Supabase rồi bấm Run để tạo đủ 12 bảng dữ liệu.',
      });
      setTimeout(() => setCopiedSql(false), 2600);
    } catch {
      setError('Không thể tự động sao chép, thầy vui lòng bôi đen khung mã SQL bên dưới để copy.');
    }
  };

  const handlePush = async () => {
    setPushing(true);
    setError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        syncedAt: string;
        syncedCounts: Record<string, number>;
        status: SupabaseStatusReport;
      }>('/api/supabase/push', { method: 'POST' });
      setStatus(res.status);
      const total = Object.values(res.syncedCounts).reduce((a, b) => a + b, 0);
      showToast({
        variant: 'success',
        title: 'Đã đồng bộ dữ liệu lên Supabase',
        description: `Đã lưu thành công ${total} bản ghi lên dự án ${res.status.projectHost}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đẩy dữ liệu lên Supabase.');
    } finally {
      setPushing(false);
    }
  };

  const handlePull = async () => {
    setPulling(true);
    setError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        totalRows: number;
        pulledAt: string;
        status: SupabaseStatusReport;
      }>('/api/supabase/pull', { method: 'POST' });
      setStatus(res.status);
      showToast({
        variant: 'info',
        title: 'Đã tải dữ liệu từ Supabase',
        description:
          res.totalRows > 0
            ? `Đã đồng bộ ${res.totalRows} bản ghi từ Supabase về ứng dụng.`
            : 'Các bảng trên Supabase hiện đang trống, chưa có bản ghi nào để tải về.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu từ Supabase.');
    } finally {
      setPulling(false);
    }
  };

  if (!isOpen) return null;

  const readyCount = status?.tables.filter((t) => t.exists && !t.error).length ?? 0;
  const totalTables = status?.tables.length ?? 12;
  const totalRemoteRows = status?.tables.reduce((sum, t) => sum + (t.count || 0), 0) ?? 0;
  const busy = loading || pushing || pulling;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4 text-slate-900">
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-emerald-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Database className="h-5 w-5 text-emerald-600 shrink-0" />
              Kết Nối &amp; Đồng Bộ Dữ Liệu Supabase
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Lưu trữ toàn bộ ngân hàng câu hỏi, đề thi, học liệu, sổ điểm GVBM và lớp chủ nhiệm trực tiếp lên Supabase PostgreSQL.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-50"
            aria-label="Đóng hộp thoại Supabase"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {!isTeacher ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-sm text-amber-950">
                  <div className="font-bold">Cần tài khoản Giáo viên để quản lý Supabase</div>
                  <p className="mt-1 text-xs text-amber-800">
                    Thầy vui lòng đăng nhập tài khoản Giáo viên để kiểm tra kết nối, sao chép mã SQL tạo bảng và đồng bộ dữ liệu lên Supabase.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth('login', 'teacher');
                }}
                className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
              >
                Đăng nhập Giáo viên
              </button>
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Connection Overview */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-slate-500">Dự án Supabase đang cấu hình</div>
                  <div className="text-sm font-bold text-slate-900 font-mono truncate">
                    {status?.projectHost || 'Chưa cấu hình VITE_SUPABASE_URL'}
                  </div>
                  <div className="text-xs text-slate-600">
                    {loading ? (
                      'Đang kiểm tra 12 bảng dữ liệu trên Supabase...'
                    ) : status?.tablesReady ? (
                      <span className="text-emerald-700 font-semibold">
                        Đã sẵn sàng {readyCount}/{totalTables} bảng · Tổng {totalRemoteRows} bản ghi trên Supabase · Tự động đồng bộ khi lưu
                      </span>
                    ) : status?.configured ? (
                      <span className="text-amber-700 font-semibold">
                        Đã kết nối máy chủ Supabase ({readyCount}/{totalTables} bảng sẵn sàng) — cần chạy mã SQL khởi tạo bảng bên dưới 1 lần.
                      </span>
                    ) : (
                      <span className="text-rose-700 font-semibold">
                        Chưa tìm thấy biến môi trường VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.
                      </span>
                    )}
                  </div>
                  {status?.configured && (
                    <div className="text-[11px] text-slate-600">
                      Chế độ khóa máy chủ:{' '}
                      <span
                        className={
                          status.keyMode === 'service_role'
                            ? 'font-bold text-emerald-700'
                            : 'font-semibold text-amber-700'
                        }
                      >
                        {status.keyMode === 'service_role'
                          ? 'service_role (đã nhận Secret bảo mật)'
                          : 'publishable / anon (hãy thêm SUPABASE_SERVICE_ROLE_KEY vào Secrets để khoá an toàn)'}
                      </span>
                    </div>
                  )}
                  {status?.lastSyncAt && (
                    <div className="text-[11px] text-slate-500">
                      Đồng bộ gần nhất:{' '}
                      <span className="font-semibold text-slate-700">
                        {new Date(status.lastSyncAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadStatus()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Kiểm tra kết nối
                </button>
              </div>

              {/* SQL Setup Guide (prominent when tables are missing, collapsible otherwise) */}
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 overflow-hidden">
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70">
                  <div className="flex items-center gap-2">
                    <Code2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-emerald-950">
                        {status?.tablesReady
                          ? 'Mã SQL schema hoàn chỉnh & bảo mật Supabase (có thể chạy lại nhiều lần)'
                          : 'Bước cần làm trên Supabase: Chạy mã SQL schema hoàn chỉnh & bảo mật'}
                      </div>
                      <div className="text-[11px] text-emerald-800">
                        Mở Supabase Dashboard → <strong>SQL Editor</strong> → <strong>New query</strong> → Dán toàn bộ mã bên dưới → bấm <strong>Run</strong>.
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowSql((v) => !v)}
                      className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                    >
                      {showSql ? 'Ẩn mã SQL' : 'Xem mã SQL'}
                    </button>
                    <button
                      type="button"
                      disabled={!schemaSql}
                      onClick={() => void handleCopySql()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {copiedSql ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedSql ? 'Đã sao chép SQL' : 'Sao chép mã SQL'}
                    </button>
                  </div>
                </div>

                {showSql && (
                  <div className="p-3 bg-slate-950">
                    <pre className="max-h-56 overflow-auto text-[11px] leading-relaxed text-emerald-200 font-mono whitespace-pre">
                      {schemaSql || '-- Đang tải mã SQL...'}
                    </pre>
                  </div>
                )}
              </div>

              {/* 12 Tables Checklist */}
              {status && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Danh sách 12 bảng dữ liệu trên Supabase
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {status.tables.map((tbl) => (
                      <div
                        key={tbl.table}
                        className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
                          tbl.exists && !tbl.error
                            ? 'border-emerald-200 bg-emerald-50/35'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{tbl.label}</div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            {tbl.table}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          {tbl.exists && !tbl.error ? (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 tabular-nums">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {tbl.count}
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-amber-700">
                              Chưa tạo
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        {isTeacher && (
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Mọi thay đổi mới trên web sẽ tự động lưu lên Supabase sau khi 12 bảng đã sẵn sàng.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || !status?.tablesReady}
                onClick={() => void handlePull()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {pulling ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CloudDownload className="h-4 w-4" />
                )}
                Tải từ Supabase về web
              </button>
              <button
                type="button"
                disabled={busy || !status?.tablesReady}
                onClick={() => void handlePush()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {pushing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CloudUpload className="h-4 w-4" />
                )}
                Đẩy toàn bộ dữ liệu lên Supabase
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
