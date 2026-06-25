'use client';
import { AuthGuard } from '@/components/admin/auth-guard';
import { Sidebar } from '@/components/admin/sidebar';
import { Header } from '@/components/admin/header';
import { ToastProvider } from '@/components/admin/toast-provider';
import { useAuthStore } from '@/lib/store';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

function AdminLayoutContent({ children }: { children: React.ReactNode }) {
  const { token } = useAuthStore();
  const router = useRouter();
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hasStoredAuth, setHasStoredAuth] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const isLoginRoute = pathname === '/login';

  useEffect(() => {
    const storedToken = localStorage.getItem('auth_token');
    const storedAccessKey = localStorage.getItem('auth_access_key');
    setHasStoredAuth(Boolean(storedToken || storedAccessKey));
    setAuthChecked(true);
  }, [token]);

  const isAuthed = Boolean(token || hasStoredAuth);

  useEffect(() => {
    if (authChecked && !isAuthed && !isLoginRoute) {
      router.push('/login');
    }
  }, [authChecked, isAuthed, isLoginRoute, router]);

  if (isLoginRoute) {
    return <ToastProvider>{children}</ToastProvider>;
  }

  if (!isAuthed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-[#0f0f0f]">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar — hidden on mobile unless open */}
      <div className={`
        fixed md:relative z-50 h-full transition-transform duration-300
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
        <Sidebar />
      </div>

      <div className="flex flex-col flex-1 min-w-0">
        <Header onMenuClick={() => setSidebarOpen(!sidebarOpen)} />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminLayoutContent>{children}</AdminLayoutContent>
  );
}