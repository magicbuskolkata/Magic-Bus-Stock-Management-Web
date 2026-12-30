import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, LogOut } from 'lucide-react';

interface StockErrorBoundaryProps {
  children: ReactNode;
  scope?: 'app' | 'module';
  onReset?: () => void;
  onSignOut?: () => void;
}

interface StockErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  isChunkError: boolean;
}

function detectChunkError(err: Error): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const name = String(err?.name || '').toLowerCase();
  return (
    name.includes('chunkloaderror') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('dynamically imported module')
  );
}

export class StockErrorBoundary extends Component<
  StockErrorBoundaryProps,
  StockErrorBoundaryState
> {
  state: StockErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
    isChunkError: false,
  };

  static getDerivedStateFromError(error: Error): StockErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected error occurred while loading the screen.',
      errorStack: error?.stack || '',
      isChunkError: detectChunkError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[StockErrorBoundary]', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '', errorStack: '', isChunkError: false });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isApp = (this.props.scope || 'app') === 'app';

    const card = (
      <div
        role="alert"
        className="w-full max-w-lg rounded-2xl border border-[#DC2626]/30 bg-white p-6 text-left shadow-sm"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FDECEC] text-[#DC2626]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-[#0B2E59]">
              {this.state.isChunkError
                ? 'A new version is available'
                : 'Unable to display this screen'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#475569]">
              {this.state.isChunkError
                ? 'Your browser cached an older copy of this module after an update. Reload the page to load the latest version.'
                : this.state.errorMessage}
            </p>
          </div>
        </div>

        {!this.state.isChunkError && this.state.errorStack && (
          <details className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            <summary className="cursor-pointer font-semibold text-slate-700">
              Technical details
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px]">
              {this.state.errorStack}
            </pre>
          </details>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-4 text-xs font-bold text-white hover:bg-[#12417A]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Reload Page</span>
          </button>
          {this.props.onReset && (
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-semibold text-[#0B2E59] hover:bg-slate-50"
            >
              Try Again
            </button>
          )}
          {this.props.onSignOut && (
            <button
              type="button"
              onClick={this.props.onSignOut}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DC2626]/30 bg-white px-3.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FDECEC]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </div>
    );

    if (isApp) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7FB] px-4 py-12">
          {card}
        </div>
      );
    }

    return <div className="flex min-h-[300px] items-center justify-center p-6">{card}</div>;
  }
}
