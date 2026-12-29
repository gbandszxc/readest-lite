// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import dayjs from 'dayjs';
import { clampSyncTimeForDisplay, initDayjs } from '@/utils/time';

describe('initDayjs', () => {
  beforeEach(() => {
    // Reset dayjs locale to default before each test
    dayjs.locale('en');
  });

  it('should set the locale to English', () => {
    initDayjs('en');
    const formatted = dayjs('2024-01-15').format('MMMM');
    expect(formatted).toBe('January');
  });

  it('should set the locale to Chinese', () => {
    initDayjs('zh');
    const formatted = dayjs('2024-01-15').format('MMMM');
    // Chinese locale uses Chinese month names
    expect(formatted).toBe('一月');
  });

  it.each([
    'ja',
    'de',
    'ko',
    'ru',
    'fr',
    'es',
    'it',
    'pt',
    'pt-br',
  ])('falls back to English for unavailable interface locale %s', (locale) => {
    initDayjs('zh-CN');
    initDayjs(locale);
    expect(dayjs('2024-01-15').format('MMMM')).toBe('January');
  });

  it('should set the locale to Traditional Chinese (Taiwan)', () => {
    initDayjs('zh-tw');
    const formatted = dayjs('2024-01-15').format('MMMM');
    expect(formatted).toBe('一月');
  });

  it('should set the locale to Simplified Chinese', () => {
    initDayjs('zh-cn');
    const formatted = dayjs('2024-01-15').format('MMMM');
    expect(formatted).toBe('一月');
  });

  it('should enable relativeTime plugin', () => {
    initDayjs('en');
    // dayjs().fromNow() should work after extending relativeTime
    const past = dayjs().subtract(3, 'hour');
    const result = past.fromNow();
    expect(result).toBe('3 hours ago');
  });

  it('should enable relativeTime with a different locale', () => {
    initDayjs('zh');
    const past = dayjs().subtract(1, 'day');
    const result = past.fromNow();
    // Chinese relative time
    expect(result).toBe('1 天前');
  });

  it.each(['zh-HK', 'zh-Hant-TW', 'zh-MO'])('uses Traditional Chinese for %s', (locale) => {
    initDayjs(locale);
    expect(dayjs.locale()).toBe('zh-tw');
  });

  it('should handle locale switching', () => {
    initDayjs('en');
    expect(dayjs('2024-03-15').format('MMMM')).toBe('March');

    initDayjs('zh-SG');
    expect(dayjs('2024-03-15').format('MMMM')).toBe('三月');

    initDayjs('de');
    expect(dayjs('2024-03-15').format('MMMM')).toBe('March');
  });

  it('should work with day formatting after locale change', () => {
    initDayjs('en');
    const formatted = dayjs('2024-01-15').format('dddd');
    expect(formatted).toBe('Monday');
  });

  it('uses simplified Chinese weekday names', () => {
    initDayjs('zh-CN');
    expect(dayjs('2024-01-15').format('dddd')).toBe('星期一');
  });
});

describe('clampSyncTimeForDisplay', () => {
  it('returns a past sync timestamp unchanged', () => {
    const past = Date.now() - 60_000;
    expect(clampSyncTimeForDisplay(past)).toBe(past);
  });

  it('clamps a future timestamp from a clock-skewed peer to now (#5661)', () => {
    const before = Date.now();
    const clamped = clampSyncTimeForDisplay(before + 3_600_000);
    expect(clamped).toBeGreaterThanOrEqual(before);
    expect(clamped).toBeLessThanOrEqual(Date.now());
  });
});
