import { describe, it, expect } from 'vitest';
import {
  formatIdr,
  formatServices,
  healthTone,
  relativeTime,
  compactNumber,
} from '../admin';

describe('Admin API Helpers', () => {
  describe('formatIdr', () => {
    it('should format numbers as compact IDR', () => {
      expect(formatIdr(1000000)).toBe('Rp 1.00M');
      expect(formatIdr(500000)).toBe('Rp 500.0K');
      expect(formatIdr(0)).toBe('Rp 0');
    });

    it('should handle small numbers', () => {
      expect(formatIdr(500)).toBe('Rp 500');
      expect(formatIdr(100)).toBe('Rp 100');
    });

    it('should handle null and undefined', () => {
      expect(formatIdr(null as any)).toBe('—');
      expect(formatIdr(undefined as any)).toBe('—');
    });

    it('should handle billions', () => {
      expect(formatIdr(2500000000)).toBe('Rp 2.50B');
    });
  });

  describe('formatServices', () => {
    it('should format service array with labels', () => {
      const services = ['google-ads', 'seo', 'meta-ads'];
      const result = formatServices(services);
      expect(result).toContain('Google Ads');
      expect(result).toContain('SEO');
      expect(result).toContain('Meta Ads');
    });

    it('should handle empty array', () => {
      const result = formatServices([]);
      expect(result).toEqual([]);
    });

    it('should handle null and undefined', () => {
      expect(formatServices(null as any)).toEqual([]);
      expect(formatServices(undefined as any)).toEqual([]);
    });
  });

  describe('healthTone', () => {
    it('should return correct tone for health scores', () => {
      expect(healthTone(90)).toBe('default');
      expect(healthTone(70)).toBe('default');
      expect(healthTone(50)).toBe('warning');
      expect(healthTone(30)).toBe('destructive');
      expect(healthTone(10)).toBe('destructive');
      expect(healthTone(0)).toBe('destructive');
    });

    it('should handle null and undefined', () => {
      expect(healthTone(null)).toBe('secondary');
      expect(healthTone(undefined)).toBe('secondary');
    });
  });

  describe('relativeTime', () => {
    it('should format recent times', () => {
      const now = new Date();
      const result = relativeTime(now.toISOString());
      expect(result).toMatch(/\d+s ago/);
    });

    it('should format minutes ago', () => {
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      const result = relativeTime(fiveMinutesAgo.toISOString());
      expect(result).toMatch(/\d+m ago/);
    });

    it('should format hours ago', () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      const result = relativeTime(twoHoursAgo.toISOString());
      expect(result).toMatch(/\d+h ago/);
    });

    it('should format days ago', () => {
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const result = relativeTime(threeDaysAgo.toISOString());
      expect(result).toMatch(/\d+d ago/);
    });

    it('should handle null', () => {
      expect(relativeTime(null)).toBe('—');
    });
  });

  describe('compactNumber', () => {
    it('should format numbers in compact form', () => {
      expect(compactNumber(1000)).toBe('1.0K');
      expect(compactNumber(1500)).toBe('1.5K');
      expect(compactNumber(1000000)).toBe('1.00M');
      expect(compactNumber(2500000)).toBe('2.50M');
    });

    it('should handle small numbers', () => {
      expect(compactNumber(500)).toBe('500');
      expect(compactNumber(100)).toBe('100');
    });

    it('should handle zero', () => {
      expect(compactNumber(0)).toBe('0');
    });

    it('should handle null and undefined', () => {
      expect(compactNumber(null)).toBe('—');
      expect(compactNumber(undefined)).toBe('—');
    });

    it('should handle currency prefix', () => {
      expect(compactNumber(1000, '$')).toBe('$1.0K');
      expect(compactNumber(1000000, 'Rp')).toBe('Rp1.00M');
    });
  });
});
