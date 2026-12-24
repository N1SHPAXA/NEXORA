import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
  resetKey?: string | number;
  inline?: boolean;
  onReset?: () => void;
  onBackToLibrary?: () => void;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected application error.' };
  }

  public componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '' });
    }
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('NEXORA ErrorBoundary caught error:', error, info);
  }

  public render() {
    if (this.state.hasError) {
      const card = (
        <div className="max-w-md w-full rounded-xl border border-red-500/30 bg-[#121827] p-6 space-y-4">
          <div className="flex items-center gap-3 text-red-400">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2 className="font-display text-lg font-bold text-white">
              {this.props.inline ? 'Game Runtime Error' : 'Something went wrong'}
            </h2>
          </div>
          <p className="text-xs text-slate-300 break-words">
            {this.state.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                this.props.onReset?.();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{this.props.inline ? 'Restart Game' : 'Recover Workspace'}</span>
            </button>
            {this.props.onBackToLibrary && (
              <button
                type="button"
                onClick={this.props.onBackToLibrary}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Return to Library
              </button>
            )}
          </div>
        </div>
      );

      if (this.props.inline) {
        return <div className="w-full py-10 flex items-center justify-center">{card}</div>;
      }

      return (
        <div className="min-h-screen bg-[#0B0F19] text-slate-100 flex items-center justify-center p-6">
          {card}
        </div>
      );
    }

    return this.props.children;
  }
}

