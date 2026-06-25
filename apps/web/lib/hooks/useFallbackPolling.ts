import { useEffect, useState } from 'react';
import { useWSStatus } from '@/components/providers/ws-provider';

export function useFallbackPolling<T>(
  pollFn: () => Promise<T>,
  intervalMs: number,
  deps: any[] = [],
) {
  const { ok } = useWSStatus();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (ok) {
      setLoading(false);
      return;
    }
    let mounted = true;
    const poll = async () => {
      try {
        const result = await pollFn();
        if (mounted) setData(result);
      } catch (err) {
        console.error('[fallback-polling]', err);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    poll();
    const id = setInterval(poll, intervalMs);
    return () => { mounted = false; clearInterval(id); };
  }, [ok, intervalMs, ...deps]);

  return { data, loading, isPolling: !ok };
}
