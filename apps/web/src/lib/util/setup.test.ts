import { describe, expect, it } from 'vitest';
import { normalizeInviteCode, setupSteps } from './setup.ts';

const base = {
  pushActive: false,
  pushOffered: true,
  healthAvailability: 'available' as const,
  healthOn: false,
};

describe('setupSteps', () => {
  it('ein frisches Gerät mit allem: erst Mitteilungen, dann Health Connect', () => {
    expect(setupSteps(base)).toEqual(['notifications', 'health']);
  });

  it('was schon eingerichtet ist, wird nicht noch einmal gefragt', () => {
    expect(setupSteps({ ...base, pushActive: true })).toEqual(['health']);
    expect(setupSteps({ ...base, healthOn: true })).toEqual(['notifications']);
    expect(setupSteps({ ...base, pushActive: true, healthOn: true })).toEqual([]);
  });

  it('Push fehlt auf dem Server ganz: kein Schritt, der nur scheitern könnte', () => {
    expect(setupSteps({ ...base, pushOffered: false })).toEqual(['health']);
  });

  it('ohne Health Connect auf dem Gerät gibt es den Schritt nicht, ist es nur veraltet, schon', () => {
    for (const availability of ['unavailable', 'unsupported', null] as const) {
      expect(setupSteps({ ...base, healthAvailability: availability })).toEqual(['notifications']);
    }
    expect(setupSteps({ ...base, healthAvailability: 'update_required' })).toEqual([
      'notifications',
      'health',
    ]);
  });

  it('ein Gerät, auf dem nichts geht, hat keine Schritte', () => {
    expect(
      setupSteps({
        pushActive: false,
        pushOffered: false,
        healthAvailability: 'unsupported',
        healthOn: false,
      }),
    ).toEqual([]);
  });
});

describe('normalizeInviteCode', () => {
  it('bringt den Code in die Schreibweise mit Strichen und Großbuchstaben', () => {
    expect(normalizeInviteCode('abcd-efgh-jkmn-pqrs')).toBe('ABCD-EFGH-JKMN-PQRS');
    expect(normalizeInviteCode(' abcdefghjkmnpqrs ')).toBe('ABCD-EFGH-JKMN-PQRS');
    expect(normalizeInviteCode('ABCD EFGH JKMN PQRS')).toBe('ABCD-EFGH-JKMN-PQRS');
  });

  it('lässt Eingaben anderer Länge ohne Striche stehen, der Server sagt dann, dass sie nicht gelten', () => {
    expect(normalizeInviteCode('abc-12')).toBe('ABC12');
    expect(normalizeInviteCode('')).toBe('');
  });
});
