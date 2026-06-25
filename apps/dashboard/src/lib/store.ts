import { create } from 'zustand';

interface User {
  id: string;
  name: string;
  role: 'admin' | 'client';
  clientId?: string;
}

interface AuthStore {
  user: User | null;
  token: string | null;
  accessKey: string | null;
  login: (accessKey: string, user: User) => void;
  loginWithToken: (token: string, user: User) => void;
  logout: () => void;
  isAuthenticated: () => boolean;
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  user: null,
  token: null,
  accessKey: null,
  login: (accessKey: string, user: User) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('auth_access_key', accessKey);
      localStorage.setItem('auth_user', JSON.stringify(user));
    }
    set({ accessKey, user, token: null });
  },
  loginWithToken: (token: string, user: User) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('auth_token', token);
      localStorage.setItem('auth_user', JSON.stringify(user));
    }
    set({ token, user, accessKey: null });
  },
  logout: () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_access_key');
      localStorage.removeItem('auth_user');
    }
    set({ token: null, user: null, accessKey: null });
  },
  isAuthenticated: () => !!get().token || !!get().accessKey,
}));
