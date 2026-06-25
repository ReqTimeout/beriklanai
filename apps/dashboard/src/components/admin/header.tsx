'use client';
import { Bell, Search, LogOut, Menu } from 'lucide-react';
import { useAuthStore } from '@/lib/store';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';

interface HeaderProps {
  onMenuClick?: () => void;
}

export function Header({ onMenuClick }: HeaderProps) {
  const { user, logout } = useAuthStore();

  return (
    <header className="flex items-center justify-between px-4 md:px-6 py-4 bg-[#0f0f0f] border-b border-white/[0.06]">
      {/* Left side — hamburger on mobile */}
      <div className="flex items-center gap-3">
        <button
          onClick={onMenuClick}
          className="md:hidden p-2 text-zinc-400 hover:text-white transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Search */}
        <div className="relative hidden sm:block">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
          <input
            type="text"
            placeholder="Search clients, campaigns..."
            className="w-[320px] max-w-[320px] pl-10 pr-4 py-2 bg-white/5 border border-white/[0.08] rounded-lg text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/30 transition-colors"
          />
        </div>
      </div>

      {/* Right side */}
      <div className="flex items-center gap-4">
        {/* Notifications */}
        <button className="relative p-2 text-white/40 hover:text-white transition-colors">
          <Bell className="w-5 h-5" />
          <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full" />
        </button>

        {/* User */}
        <div className="flex items-center gap-3 pl-4 border-l border-white/[0.06]">
          <Avatar className="w-8 h-8">
            <AvatarFallback className="bg-violet-600 text-white text-sm">BO</AvatarFallback>
          </Avatar>
          <div className="flex flex-col">
            <span className="text-sm font-medium text-white">{user?.name || 'Boss'}</span>
            <span className="text-[10px] text-white/30 uppercase tracking-wider">Admin</span>
          </div>
          <button onClick={logout} className="p-2 text-white/30 hover:text-red-400 transition-colors ml-2">
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
