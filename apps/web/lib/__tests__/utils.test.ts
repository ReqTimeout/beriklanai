import { describe, it, expect } from 'vitest';
import {
  formatIDR,
  formatUSD,
  formatCompact,
  formatPercent,
  formatRelativeTime,
  cn,
} from '../utils';

describe('Utility Functions', () => {
  describe('formatIDR', () => {
    it('should format numbers as IDR currency', () => {
      expect(formatIDR(1000000)).toBe('Rp 1.000.000');
      expect(formatIDR(500000)).toBe('Rp 500.000');
      expect(formatIDR(0)).toBe('Rp 0');
    });

    it('should handle negative numbers', () => {
      expect(formatIDR(-1000000)).toBe('Rp -1.000.000');
    });

    it('should handle null and undefined', () => {
      expect(formatIDR(null)).toBe('Rp 0');
      expect(formatIDR(undefined)).toBe('Rp 0');
    });
  });

  describe('formatUSD', () => {
    it('should format numbers as USD currency', () => {
      expect(formatUSD(1000)).toBe('$1,000.00');
      expect(formatUSD(500.5)).toBe('$500.50');
      expect(formatUSD(0)).toBe('$0.00');
    });

    it('should handle null and undefined', () => {
      expect(formatUSD(null)).toBe('$0');
      expect(formatUSD(undefined)).toBe('$0');
    });
  });

  describe('formatCompact', () => {
    it('should format numbers in compact form', () => {
      expect(formatCompact(1200)).toBe('1.2K');
      expect(formatCompact(1200000)).toBe('1.2M');
      expect(formatCompact(1200000000)).toBe('1.2B');
    });

    it('should handle null and undefined', () => {
      expect(formatCompact(null)).toBe('0');
      expect(formatCompact(undefined)).toBe('0');
    });
  });

  describe('formatPercent', () => {
    it('should format numbers as percentage', () => {
      expect(formatPercent(0.5)).toBe('0.5%');
      expect(formatPercent(0.755, 2)).toBe('0.76%');
      expect(formatPercent(0)).toBe('0.0%');
    });

    it('should handle null and undefined', () => {
      expect(formatPercent(null)).toBe('0%');
      expect(formatPercent(undefined)).toBe('0%');
    });
  });

  describe('formatRelativeTime', () => {
    it('should format recent times', () => {
      const now = new Date();
      const result = formatRelativeTime(now);
      expect(result).toMatch(/\d+s ago/);
    });

    it('should format minutes ago', () => {
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      const result = formatRelativeTime(fiveMinutesAgo);
      expect(result).toMatch(/\d+m ago/);
    });

    it('should format hours ago', () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      const result = formatRelativeTime(twoHoursAgo);
      expect(result).toMatch(/\d+h ago/);
    });

    it('should format days ago', () => {
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const result = formatRelativeTime(threeDaysAgo);
      expect(result).toMatch(/\d+d ago/);
    });
  });

  describe('cn', () => {
    it('should merge class names', () => {
      expect(cn('text-red-500', 'bg-blue-500')).toBe('text-red-500 bg-blue-500');
    });

    it('should handle conditional classes', () => {
      expect(cn('base', true && 'active', false && 'hidden')).toBe('base active');
    });

    it('should handle undefined and null', () => {
      expect(cn('base', undefined, null)).toBe('base');
    });
  });
});
