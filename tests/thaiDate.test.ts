import { describe, expect, it } from 'vitest';
import { formatThaiDate, parseThaiDate } from '../src/thaiDate';

describe('Thai Buddhist Era dates', () => {
  it('displays BE while retaining Gregorian ISO dates for SQL', () => {
    expect(formatThaiDate('2026-12-11')).toBe('11/12/2569');
    expect(parseThaiDate('11/12/2569')).toBe('2026-12-11');
  });
  it('validates leap days in the Gregorian calendar, not the display year', () => {
    expect(parseThaiDate('29/02/2567')).toBe('2024-02-29');
    expect(parseThaiDate('29/02/2566')).toBeNull();
    expect(formatThaiDate('2024-02-29')).toBe('29/02/2567');
  });
  it('rejects nonexistent dates and incorrect input formats', () => {
    for (const value of ['31/04/2569', '00/12/2569', '01/13/2569', '2026-12-11', '11/12/2026', '']) {
      expect(parseThaiDate(value)).toBeNull();
    }
  });
  it('handles year boundaries and single-digit input', () => {
    expect(parseThaiDate('1/1/2570')).toBe('2027-01-01');
    expect(formatThaiDate('2026-12-31')).toBe('31/12/2569');
  });
});
