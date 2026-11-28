import { describe, expect, it } from 'vitest';
import {
  apkName,
  type GithubRelease,
  isNewer,
  isPrerelease,
  parseVersion,
  pickServerUpdate,
  pickUpdate,
  releaseNotes,
  releasesUrl,
  repoOf,
  shaOf,
} from './update.ts';

describe('parseVersion', () => {
  it('liest Tags und Versionen, mit und ohne v', () => {
    expect(parseVersion('v0.3.0')).toEqual({ major: 0, minor: 3, patch: 0, pre: [] });
    expect(parseVersion('0.3.0-rc.2')).toEqual({ major: 0, minor: 3, patch: 0, pre: ['rc', 2] });
    expect(parseVersion(' v12.0.9-beta.1.x ')?.pre).toEqual(['beta', 1, 'x']);
  });

  it.each(['', 'latest', '0.3', 'v1.2.3.4', '1.2.x', 'v-1.2.3', '0.3.0-'])(
    '%j ist keine Version',
    (v) => {
      expect(parseVersion(v)).toBeNull();
    },
  );
});

describe('isNewer', () => {
  it.each([
    ['0.3.0', '0.2.9'],
    ['0.10.0', '0.9.0'],
    ['1.0.0', '0.99.99'],
    ['0.3.0-rc.2', '0.3.0-rc.1'],
    ['0.3.0-rc.10', '0.3.0-rc.2'],
    ['0.3.0', '0.3.0-rc.2'],
    ['0.3.1-rc.1', '0.3.0'],
    ['0.3.0-rc.1', '0.3.0-beta.9'],
    ['0.3.0-rc.1.1', '0.3.0-rc.1'],
    ['0.3.0-rc.1', '0.3.0-1'],
  ])('%s ist neuer als %s', (a, b) => {
    expect(isNewer(a, b)).toBe(true);
    expect(isNewer(b, a)).toBe(false);
  });

  it('gleiche Versionen sind nicht neuer, unlesbare nie', () => {
    expect(isNewer('0.3.0', '0.3.0')).toBe(false);
    expect(isNewer('v0.3.0', '0.3.0')).toBe(false);
    expect(isNewer('0.3.0-rc.2', '0.3.0-rc.2')).toBe(false);
    expect(isNewer('kaputt', '0.3.0')).toBe(false);
    expect(isNewer('0.3.0', 'kaputt')).toBe(false);
  });

  it('erkennt Vorabversionen', () => {
    expect(isPrerelease('0.3.0-rc.2')).toBe(true);
    expect(isPrerelease('0.3.0')).toBe(false);
    expect(isPrerelease('kaputt')).toBe(false);
  });
});

describe('repoOf und releasesUrl', () => {
  it('liest Owner und Repository aus der Quelltext-Adresse', () => {
    const r = repoOf('https://github.com/Nicgeon/double-sweat');
    expect(r).toEqual({ owner: 'Nicgeon', repo: 'double-sweat' });
    expect(repoOf('https://github.com/Nicgeon/double-sweat.git/')?.repo).toBe('double-sweat');
    expect(releasesUrl(r as { owner: string; repo: string })).toBe(
      'https://api.github.com/repos/Nicgeon/double-sweat/releases?per_page=15',
    );
  });

  it('Adressen außerhalb von github.com ergeben nichts: dann gibt es keine Prüfung', () => {
    expect(repoOf('https://gitlab.com/a/b')).toBeNull();
    expect(repoOf('http://github.com/a/b')).toBeNull();
    expect(repoOf('https://github.com/a')).toBeNull();
    expect(repoOf('kein url')).toBeNull();
  });
});

describe('releaseNotes', () => {
  const body = [
    '## Installation',
    '',
    'Text.',
    '',
    '## Prüfen',
    '- SHA-256: `abc`',
    '',
    '## Änderungen',
    '',
    '- Health Connect schlägt Check-ins vor',
    '- Kamera mit Zoom',
    '',
    '## Später',
    '- gehört nicht dazu',
  ].join('\r\n');

  it('liest die Zeilen unter "Änderungen" bis zur nächsten Überschrift', () => {
    expect(releaseNotes(body)).toEqual(['Health Connect schlägt Check-ins vor', 'Kamera mit Zoom']);
  });

  it('ohne diese Überschrift oder ohne Text gibt es keine Zeilen', () => {
    expect(releaseNotes('Ein selbst geschriebener Text')).toEqual([]);
    expect(releaseNotes('')).toEqual([]);
    expect(releaseNotes(null)).toEqual([]);
    expect(releaseNotes('## Changes\n- one')).toEqual(['one']);
  });

  it('begrenzt die Länge', () => {
    const many = `## Änderungen\n${Array.from({ length: 50 }, (_, i) => `- ${i}`).join('\n')}`;
    expect(releaseNotes(many)).toHaveLength(20);
  });
});

describe('shaOf und apkName', () => {
  it('liest die Angabe von GitHub', () => {
    const hex = 'AB'.repeat(32);
    expect(shaOf(`sha256:${hex}`)).toBe(hex.toLowerCase());
    expect(shaOf(`sha1:${hex}`)).toBeNull();
    expect(shaOf('sha256:abc')).toBeNull();
    expect(shaOf(null)).toBeNull();
    expect(shaOf(undefined)).toBeNull();
  });

  it('benennt die APK wie der Release-Workflow', () => {
    expect(apkName('0.3.0', 'foss')).toBe('double-sweat-0.3.0.apk');
    expect(apkName('0.3.0-rc.2', 'fcm')).toBe('double-sweat-0.3.0-rc.2-fcm.apk');
  });
});

const sha = 'cd'.repeat(32);
const release = (tag: string, over: Partial<GithubRelease> = {}): GithubRelease => ({
  tag_name: tag,
  draft: false,
  prerelease: tag.includes('-'),
  html_url: `https://github.com/Nicgeon/double-sweat/releases/tag/${tag}`,
  body: '## Änderungen\n- etwas',
  assets: [
    {
      name: `double-sweat-${tag.slice(1)}.apk`,
      size: 5_000_000,
      browser_download_url: `https://github.com/Nicgeon/double-sweat/releases/download/${tag}/double-sweat-${tag.slice(1)}.apk`,
      digest: `sha256:${sha}`,
    },
    {
      name: 'SHA256SUMS',
      size: 100,
      browser_download_url: `https://github.com/Nicgeon/double-sweat/releases/download/${tag}/SHA256SUMS`,
    },
  ],
  ...over,
});

describe('pickUpdate', () => {
  const releases = [
    release('v0.3.0-rc.2'),
    release('v0.3.0'),
    release('v0.2.0'),
    release('v0.3.0-rc.1'),
  ];

  it('stabile Version: nur stabile Releases zählen, Vorabversionen nicht', () => {
    const info = pickUpdate(releases, '0.2.0', { beta: false, flavor: 'foss' });
    expect(info?.version).toBe('0.3.0');
    expect(info?.prerelease).toBe(false);
    expect(info?.asset).toEqual({
      name: 'double-sweat-0.3.0.apk',
      url: 'https://github.com/Nicgeon/double-sweat/releases/download/v0.3.0/double-sweat-0.3.0.apk',
      size: 5_000_000,
      sha256: sha,
    });
    expect(info?.sumsUrl).toBe(
      'https://github.com/Nicgeon/double-sweat/releases/download/v0.3.0/SHA256SUMS',
    );
    expect(info?.notes).toEqual(['etwas']);
  });

  it('wer Vorabversionen will, bekommt auch sie, aber immer die neueste', () => {
    expect(pickUpdate(releases, '0.2.0', { beta: true, flavor: 'foss' })?.version).toBe('0.3.0');
    expect(
      pickUpdate([release('v0.3.0-rc.2'), release('v0.3.0-rc.1')], '0.3.0-rc.1', {
        beta: true,
        flavor: 'foss',
      })?.version,
    ).toBe('0.3.0-rc.2');
    expect(
      pickUpdate([release('v0.3.0-rc.2')], '0.2.0', { beta: true, flavor: 'foss' })?.prerelease,
    ).toBe(true);
  });

  it('ohne den Wunsch nach Vorabversionen bleibt eine Vorabversion unsichtbar', () => {
    expect(
      pickUpdate([release('v0.3.0-rc.2')], '0.2.0', { beta: false, flavor: 'foss' }),
    ).toBeNull();
  });

  it('gibt nichts zurück, wenn die installierte Version schon die neueste ist, auch nicht eine ältere', () => {
    expect(pickUpdate(releases, '0.3.0', { beta: true, flavor: 'foss' })).toBeNull();
    expect(pickUpdate(releases, '0.4.0', { beta: true, flavor: 'foss' })).toBeNull();
    expect(pickUpdate([], '0.3.0', { beta: true, flavor: 'foss' })).toBeNull();
  });

  it('Entwürfe und Tags ohne Version zählen nie', () => {
    const odd = [release('v9.9.9', { draft: true }), release('nightly'), release('v0.3.0')];
    expect(pickUpdate(odd, '0.2.0', { beta: true, flavor: 'foss' })?.version).toBe('0.3.0');
  });

  it('wählt die Datei der eigenen Variante; fehlt sie, bleibt nur der Hinweis auf die Release-Seite', () => {
    const fcm = pickUpdate(releases, '0.2.0', { beta: false, flavor: 'fcm' });
    expect(fcm?.version).toBe('0.3.0');
    expect(fcm?.asset).toBeNull();
    expect(fcm?.pageUrl).toBe('https://github.com/Nicgeon/double-sweat/releases/tag/v0.3.0');
    const both = release('v0.3.0');
    both.assets.push({
      name: 'double-sweat-0.3.0-fcm.apk',
      size: 6_000_000,
      browser_download_url:
        'https://github.com/Nicgeon/double-sweat/releases/download/v0.3.0/double-sweat-0.3.0-fcm.apk',
    });
    const picked = pickUpdate([both], '0.2.0', { beta: false, flavor: 'fcm' });
    expect(picked?.asset?.name).toBe('double-sweat-0.3.0-fcm.apk');
    expect(picked?.asset?.sha256).toBeNull();
  });

  it('eine Vorabversion hat dieselbe Nummer wie das stabile Release, das folgt', () => {
    expect(
      pickUpdate([release('v0.3.0')], '0.3.0-rc.2', { beta: false, flavor: 'foss' })?.version,
    ).toBe('0.3.0');
  });
});

describe('pickServerUpdate', () => {
  const apk = (
    version: string,
    flavor = 'fcm',
    over: Partial<{ size: number; sha256: string }> = {},
  ) => ({
    name: `double-sweat-${version}${flavor === 'fcm' ? '-fcm' : ''}.apk`,
    version,
    flavor,
    prerelease: version.includes('-'),
    size: 5_000_000,
    sha256: sha,
    ...over,
  });
  const o = { beta: false, flavor: 'fcm', origin: 'https://sweat.example.org' };

  it('wählt das neueste Update der eigenen Variante und lädt vom Server selbst', () => {
    const { offered, info } = pickServerUpdate(
      [apk('0.3.0'), apk('0.4.0'), apk('0.4.0', 'foss')],
      '0.3.0-rc.2',
      o,
    );
    expect(offered).toBe(true);
    expect(info).toEqual({
      source: 'server',
      version: '0.4.0',
      prerelease: false,
      pageUrl: null,
      notes: [],
      asset: {
        name: 'double-sweat-0.4.0-fcm.apk',
        url: 'https://sweat.example.org/api/v1/app/updates/double-sweat-0.4.0-fcm.apk',
        size: 5_000_000,
        sha256: sha,
      },
      sumsUrl: null,
    });
  });

  it('Vorabversionen nur auf Wunsch', () => {
    const list = [apk('0.4.0-rc.1')];
    expect(pickServerUpdate(list, '0.3.0', o)).toEqual({ offered: true, info: null });
    const wanted = pickServerUpdate(list, '0.3.0', { ...o, beta: true });
    expect(wanted.info?.version).toBe('0.4.0-rc.1');
    expect(wanted.info?.prerelease).toBe(true);
  });

  it('bietet der Server für die Variante etwas an, aber nichts Neueres, ist er trotzdem die Quelle', () => {
    expect(pickServerUpdate([apk('0.3.0')], '0.3.0', o)).toEqual({ offered: true, info: null });
    expect(pickServerUpdate([apk('0.2.0')], '0.3.0', o)).toEqual({ offered: true, info: null });
  });

  it('hat der Server nichts für die Variante, ist er keine Quelle (dann gilt GitHub)', () => {
    expect(pickServerUpdate([], '0.3.0', o)).toEqual({ offered: false, info: null });
    expect(pickServerUpdate([apk('0.4.0', 'foss')], '0.3.0', o)).toEqual({
      offered: false,
      info: null,
    });
  });

  it('der Dateiname wird für die Adresse maskiert, eine unlesbare Prüfsumme bleibt leer', () => {
    const odd = apk('0.4.0', 'fcm', { sha256: 'kaputt' });
    const { info } = pickServerUpdate([odd], '0.3.0', { ...o, origin: 'https://s.example' });
    expect(info?.asset?.sha256).toBeNull();
    expect(info?.asset?.url).toBe(
      'https://s.example/api/v1/app/updates/double-sweat-0.4.0-fcm.apk',
    );
  });
});
