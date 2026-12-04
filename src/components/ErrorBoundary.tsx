import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Lỗi hiển thị không mong muốn.',
    };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info.componentStack);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      const isChunkError =
        this.state.errorMessage.includes('Failed to fetch dynamically imported module') ||
        this.state.errorMessage.includes('Importing a module script failed') ||
        this.state.errorMessage.includes('error loading dynamically imported module');

      return (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-sm max-w-xl mx-auto my-8 space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 border border-amber-200 text-amber-600">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {isChunkError
                ? 'Phiên bản giao diện vừa được cập nhật'
                : 'Mục này vừa gặp sự cố nhỏ khi hiển thị'}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              {isChunkError
                ? 'Thầy/cô bấm nút bên dưới để làm mới trang và tải bản mới nhất nhé.'
                : 'Hệ thống đã cô lập lỗi để không ảnh hưởng tới các phần khác. Thầy/cô có thể thử tải lại hoặc quay về Trang chủ.'}
            </p>
            {this.state.errorMessage && !isChunkError && (
              <p className="mt-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-[11px] font-mono text-slate-500 truncate">
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (isChunkError) {
                  window.location.reload();
                  return;
                }
                this.setState({ hasError: false, errorMessage: '' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {isChunkError ? 'Làm mới trang ngay' : 'Thử tải lại mục này'}
            </button>
            {this.props.onGoHome && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: '' });
                  this.props.onGoHome?.();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Home className="h-3.5 w-3.5" />
                Về Trang chủ
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
