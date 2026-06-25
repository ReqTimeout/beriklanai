/**
 * Auto-Refresh Hook
 * Configurable polling interval for data fetching
 */

import { useEffect, useRef, useState, useCallback } from 'react';

interface UseAutoRefreshOptions {
  interval?: number;
  enabled?: boolean;
  onRefresh?: () => any;
  immediate?: boolean;
}

export function useAutoRefresh(options: UseAutoRefreshOptions = {}) {
  const {
    interval = 60000,
    enabled = true,
    onRefresh,
    immediate = true,
  } = options;

  const [refreshCount, setRefreshCount] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const triggerRefresh = useCallback(async () => {
    if (!onRefresh) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
      setLastRefreshed(new Date());
      setRefreshCount((prev) => prev + 1);
    } catch (error) {
      console.error('Auto-refresh failed:', error);
    } finally {
      setIsRefreshing(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    if (!enabled || !onRefresh) return;

    if (immediate) {
      triggerRefresh();
    }

    timerRef.current = setInterval(() => {
      triggerRefresh();
    }, interval);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [enabled, interval, triggerRefresh, immediate]);

  const forceRefresh = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    triggerRefresh();
    timerRef.current = setInterval(() => {
      triggerRefresh();
    }, interval);
  }, [triggerRefresh, interval]);

  const pause = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const resume = useCallback(() => {
    if (!timerRef.current && enabled) {
      timerRef.current = setInterval(() => {
        triggerRefresh();
      }, interval);
    }
  }, [enabled, interval, triggerRefresh]);

  return {
    refreshCount,
    isRefreshing,
    lastRefreshed,
    forceRefresh,
    pause,
    resume,
  };
}

// Simple interval hook (lighter version)
export function useInterval(callback: () => void, delay: number | null) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (delay === null) return;
    const id = setInterval(() => savedCallback.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}