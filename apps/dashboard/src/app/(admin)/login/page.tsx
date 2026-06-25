'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/lib/store';
import { Shield, KeyRound, Eye, EyeOff, Loader2 } from 'lucide-react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

function resolveApiBase(): string {
  if (typeof window === 'undefined') return API_BASE;
  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (isLocalHost && API_BASE.includes('5.189.151.218')) {
    return 'http://localhost:3000';
  }
  return API_BASE;
}

export default function AdminLoginPage() {
  const router = useRouter();
  const { loginWithToken } = useAuthStore();
  const [accessKey, setAccessKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showKey, setShowKey] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch(`${resolveApiBase()}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_key: accessKey }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setError(data.message || 'Login failed. Check your access key.');
        setLoading(false);
        return;
      }

      localStorage.setItem('auth_access_key', accessKey);
      loginWithToken(data.token, { id: 'admin', name: 'Boss Angga', role: 'admin' });
      router.push('/dashboard');
    } catch (err: any) {
      setError(err.message || 'Network error. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-950 p-4 relative overflow-hidden">
      {/* Background ambient effects */}
      <div className="absolute inset-0 bg-gradient-to-br from-violet-950/20 via-zinc-950 to-cyan-950/20"></div>
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-violet-600/10 rounded-full blur-[128px]"></div>
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-cyan-600/10 rounded-full blur-[128px]"></div>

      <div className="relative w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br from-violet-600 to-purple-600 shadow-xl shadow-violet-500/25 mb-6">
            <Shield className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-white tracking-tight mb-1">BERIKLAN</h1>
          <p className="text-xs text-zinc-500 uppercase tracking-[0.2em]">Agency OS</p>
        </div>

        {/* Login Card */}
        <Card className="bg-zinc-900/80 border-zinc-800/60 backdrop-blur-xl rounded-2xl shadow-2xl shadow-black/20">
          <CardContent className="p-8 space-y-6">
            <div className="text-center space-y-1">
              <h2 className="text-lg font-semibold text-white">Command Centre Access</h2>
              <p className="text-sm text-zinc-500">Enter your access key to continue</p>
            </div>

            <form onSubmit={handleLogin} className="space-y-5">
              <div className="space-y-2">
                <label className="text-xs text-zinc-400 uppercase tracking-wider font-medium">Access Key</label>
                <div className="relative group">
                  <div className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500 group-focus-within:text-violet-400 transition-colors">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <Input
                    type={showKey ? 'text' : 'password'}
                    value={accessKey}
                    onChange={(e) => setAccessKey(e.target.value)}
                    placeholder="E4im9pT8YODGHYo8kBJL..."
                    className="pl-11 pr-10 bg-zinc-800/80 border-zinc-700/50 text-white placeholder:text-zinc-600 focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/20 focus:bg-zinc-800 transition-all duration-200 font-mono text-sm"
                    autoComplete="off"
                    spellCheck="false"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors p-1"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-center gap-2 text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-3">
                  <div className="w-1 h-1 rounded-full bg-red-400"></div>
                  {error}
                </div>
              )}

              <Button
                type="submit"
                disabled={loading || !accessKey}
                className="w-full bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-medium py-2.5 rounded-xl shadow-lg shadow-violet-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 group"
              >
                {loading ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Authenticating...
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    LOGIN
                    <span className="group-hover:translate-x-0.5 transition-transform">→</span>
                  </span>
                )}
              </Button>
            </form>

            <div className="pt-4 border-t border-zinc-800/50 text-center">
              <p className="text-xs text-zinc-600">
                Forgot access key? Contact your administrator
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Footer */}
        <p className="text-center text-[10px] text-zinc-700 mt-8">
          Secured by OpenClaw Agency OS · v2.0
        </p>
      </div>
    </div>
  );
}
