'use client';
import { Component, ReactNode } from 'react';
import { RefreshCw, AlertCircle, Home } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  title?: string;
  description?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="flex flex-col items-center justify-center py-16 px-4 animate-fade-in">
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 mb-6">
            <AlertCircle className="w-10 h-10 text-red-400" />
          </div>
          <h2 className="text-xl font-semibold text-white mb-2">
            {this.props.title || 'Terjadi Kesalahan'}
          </h2>
          <p className="text-zinc-400 text-sm text-center max-w-md mb-6">
            {this.props.description || this.state.error?.message || 'Halaman gagal dimuat. Silakan coba lagi.'}
          </p>
          <div className="flex items-center gap-3">
            <Button
              onClick={this.handleReset}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Coba Lagi
            </Button>
            <Button
              onClick={() => window.location.href = '/dashboard'}
              variant="outline"
              className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
            >
              <Home className="w-4 h-4 mr-2" />
              ke Dashboard
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}