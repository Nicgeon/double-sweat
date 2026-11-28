/** Eine Versionsnummer wie "0.3.0" oder "0.3.0-rc.2" (SemVer ohne Build-Zusatz). */
export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  /** Teile hinter dem Bindestrich ("rc.2" → ["rc", 2]); leer bei einer stabilen Version */
  pre: (string | number)[];
}

export function parseSemVer(raw: string): SemVer | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(raw);
  if (!m) return null;
  const pre = (m[4] ?? '')
    .split('.')
    .filter((p) => p !== '')
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre };
}

/**
 * Vorrang nach SemVer: 0.3.0-rc.1 < 0.3.0-rc.2 < 0.3.0 < 0.3.1. Negativ, wenn a älter ist als b, null bei gleich.
 * (Dieselbe Regel steht in apps/web/src/lib/util/update.ts.)
 */
export function compareSemVer(a: SemVer, b: SemVer): number {
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  }
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}
