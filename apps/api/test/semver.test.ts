import { describe, expect, it } from 'vitest';
import { compareSemVer, parseSemVer } from '../src/util/semver.js';

const cmp = (a: string, b: string) =>
  compareSemVer(
    parseSemVer(a) as NonNullable<ReturnType<typeof parseSemVer>>,
    parseSemVer(b) as NonNullable<ReturnType<typeof parseSemVer>>,
  );

describe('SemVer', () => {
  it('liest Versionen, lehnt anderes ab', () => {
    expect(parseSemVer('0.3.0')).toEqual({ major: 0, minor: 3, patch: 0, pre: [] });
    expect(parseSemVer('0.3.0-rc.2')).toEqual({ major: 0, minor: 3, patch: 0, pre: ['rc', 2] });
    for (const bad of ['', 'v0.3.0', '0.3', '1.2.3.4', '0.3.0-', 'latest']) {
      expect(parseSemVer(bad), bad).toBeNull();
    }
  });

  it('ordnet wie SemVer: Vorabversion vor dem stabilen Release derselben Nummer', () => {
    const ascending = [
      '0.2.9',
      '0.3.0-rc.1',
      '0.3.0-rc.2',
      '0.3.0-rc.10',
      '0.3.0',
      '0.3.1-rc.1',
      '0.10.0',
      '1.0.0',
    ];
    for (let i = 0; i < ascending.length - 1; i++) {
      expect(
        cmp(ascending[i] as string, ascending[i + 1] as string),
        `${ascending[i]} < ${ascending[i + 1]}`,
      ).toBeLessThan(0);
      expect(cmp(ascending[i + 1] as string, ascending[i] as string)).toBeGreaterThan(0);
    }
    expect(cmp('0.3.0', '0.3.0')).toBe(0);
    expect(cmp('0.3.0-rc.2', '0.3.0-rc.2')).toBe(0);
  });
});
