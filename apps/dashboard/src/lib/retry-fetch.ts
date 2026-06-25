/**
 * Retry Fetch with Exponential Backoff
 * Wraps fetch calls with automatic retry logic
 */

interface RetryOptions {
  maxRetries?: number;
  baseDelay?: number;
  maxDelay?: number;
  retryableStatuses?: number[];
  onRetry?: (attempt: number, delay: number) => void;
}

const DEFAULT_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  baseDelay: 1000,
  maxDelay: 30000,
  retryableStatuses: [408, 429, 500, 502, 503, 504],
  onRetry: () => {},
};

export async function retryFetch(
  url: string,
  options: RequestInit & RetryOptions = {}
): Promise<Response> {
  const {
    maxRetries,
    baseDelay,
    maxDelay,
    retryableStatuses,
    onRetry,
    ...fetchOptions
  } = { ...DEFAULT_OPTIONS, ...options };

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, fetchOptions);

      // Don't retry successful responses
      if (response.ok) return response;

      // Don't retry non-retryable status codes
      if (!retryableStatuses.includes(response.status)) return response;

      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);

      if (attempt < maxRetries) {
        // Exponential backoff with jitter
        const delay = Math.min(
          baseDelay * Math.pow(2, attempt) + Math.random() * 1000,
          maxDelay
        );
        onRetry(attempt + 1, delay);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    } catch (error: any) {
      lastError = error;

      if (attempt < maxRetries) {
        const delay = Math.min(
          baseDelay * Math.pow(2, attempt) + Math.random() * 1000,
          maxDelay
        );
        onRetry(attempt + 1, delay);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError || new Error('Max retries exceeded');
}

// TanStack Query retry wrapper
export function withRetry<T>(
  fn: () => Promise<T>,
  options?: Omit<RetryOptions, 'onRetry'>
): Promise<T> {
  return fn().catch(async (error: Error) => {
    const { maxRetries = 3, baseDelay = 1000, maxDelay = 30000 } = options || {};
    let lastError = error;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const delay = Math.min(baseDelay * Math.pow(2, attempt - 1) + Math.random() * 1000, maxDelay);
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const result = await fn();
        return result;
      } catch (retryError: any) {
        lastError = retryError;
      }
    }

    throw lastError;
  });
}