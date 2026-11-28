/**
 * Update-Prüfung der Android-App: Was gibt es bei GitHub als neueste Version, und ist sie neuer als die installierte?
 * Reine Funktionen ohne Netz und ohne Android, damit sich alles ohne Handy testen lässt.
 */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** Teile hinter dem Bindestrich ("rc.2" → ["rc", 2]); leer bei einer stabilen Version */
  pre: (string | number)[];
}

/** Liest "v0.3.0-rc.2" oder "0.3.0"; alles andere ergibt null. */
export function parseVersion(raw: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(raw.trim());
  if (!m) return null;
  const pre = (m[4] ?? '')
    .split('.')
    .filter((p) => p !== '')
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre };
}

/**
 * Vorrang nach SemVer: 0.3.0-rc.1 < 0.3.0-rc.2 < 0.3.0 < 0.3.1. Eine Vorabversion steht vor der stabilen Version
 * derselben Nummer; Zahlen in der Vorabkennung zählen als Zahl (rc.2 < rc.10), Zahlen stehen vor Text.
 * Negativ, wenn a älter ist als b, null bei gleich.
 */
export function compareVersions(a: Version, b: Version): number {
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

/** Ist `candidate` neuer als `current`? Mit einer unlesbaren Angabe nie. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  return !!a && !!b && compareVersions(a, b) > 0;
}

/** Steht hinter der Nummer eine Vorabkennung ("0.3.0-rc.2")? */
export const isPrerelease = (version: string): boolean =>
  (parseVersion(version)?.pre.length ?? 0) > 0;

/** Das, was die App von einem Release der GitHub-API braucht. */
export interface GithubAsset {
  name: string;
  size: number;
  browser_download_url: string;
  /** "sha256:…", von GitHub für jede Datei berechnet (bei sehr alten Dateien null) */
  digest?: string | null;
}
export interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  body?: string | null;
  assets: GithubAsset[];
}

export interface UpdateInfo {
  /** Woher das Update kommt: von GitHub oder vom eigenen Server */
  source: 'github' | 'server';
  /** Versionsnummer ohne "v" */
  version: string;
  prerelease: boolean;
  /** Seite des Releases bei GitHub (null bei einem Update vom eigenen Server) */
  pageUrl: string | null;
  /** Die Zeilen unter "Änderungen" aus dem Text des Releases */
  notes: string[];
  /** Die APK dieser App-Variante, falls das Release sie enthält (sonst nur der Hinweis auf die Release-Seite) */
  asset: { name: string; url: string; size: number; sha256: string | null } | null;
  /** Adresse der Prüfsummen-Datei des Releases, falls es eine gibt (für den Fall ohne `digest`) */
  sumsUrl: string | null;
}

/** Owner und Name des Repositorys aus der Quelltext-Adresse; null, wenn sie nicht auf github.com liegt. */
export function repoOf(sourceUrl: string): { owner: string; repo: string } | null {
  try {
    const u = new URL(sourceUrl);
    if (u.protocol !== 'https:' || u.hostname !== 'github.com') return null;
    const [owner, repo] = u.pathname.split('/').filter(Boolean);
    return owner && repo ? { owner, repo: repo.replace(/\.git$/, '') } : null;
  } catch {
    return null;
  }
}

export const releasesUrl = (r: { owner: string; repo: string }): string =>
  `https://api.github.com/repos/${r.owner}/${r.repo}/releases?per_page=15`;

/** Die Zeilen unter der Überschrift "Änderungen" im Text des Releases (so schreibt sie der Release-Workflow). */
export function releaseNotes(body: string | null | undefined): string[] {
  if (!body) return [];
  const lines = body.replace(/\r/g, '').split('\n');
  const start = lines.findIndex((l) =>
    /^#{1,3}\s*(Änderungen|Changes|What's Changed)\s*$/i.test(l.trim()),
  );
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line.trim())) break;
    const text = line.replace(/^\s*[-*]\s+/, '').trim();
    if (text) out.push(text);
    if (out.length >= 20) break;
  }
  return out;
}

/** Der Dateiname der APK, wie ihn der Release-Workflow vergibt. */
export const apkName = (version: string, flavor: string): string =>
  `double-sweat-${version}${flavor === 'fcm' ? '-fcm' : ''}.apk`;

/** "sha256:ABC…" → "abc…"; alles andere null. */
export function shaOf(digest: string | null | undefined): string | null {
  const m = /^sha256:([0-9a-f]{64})$/i.exec((digest ?? '').trim());
  return m?.[1] ? m[1].toLowerCase() : null;
}

/**
 * Wählt das neueste Release, das neuer ist als die installierte Version. Entwürfe zählen nie; Vorabversionen nur, wenn
 * sie gewünscht sind. Gibt null, wenn nichts Neueres da ist.
 */
export function pickUpdate(
  releases: GithubRelease[],
  current: string,
  options: { beta: boolean; flavor: string },
): UpdateInfo | null {
  let best: { release: GithubRelease; version: Version } | null = null;
  for (const release of releases) {
    if (release.draft || (release.prerelease && !options.beta)) continue;
    const version = parseVersion(release.tag_name);
    if (!version || !isNewer(release.tag_name, current)) continue;
    if (!best || compareVersions(version, best.version) > 0) best = { release, version };
  }
  if (!best) return null;
  const { release } = best;
  const version = release.tag_name.replace(/^v/, '');
  const wanted = apkName(version, options.flavor);
  const asset = release.assets.find((a) => a.name === wanted);
  const sums = release.assets.find((a) => a.name === 'SHA256SUMS');
  return {
    source: 'github',
    version,
    prerelease: release.prerelease,
    pageUrl: release.html_url,
    notes: releaseNotes(release.body),
    asset: asset
      ? {
          name: asset.name,
          url: asset.browser_download_url,
          size: asset.size,
          sha256: shaOf(asset.digest),
        }
      : null,
    sumsUrl: sums?.browser_download_url ?? null,
  };
}

/** Eine APK, die der eigene Server anbietet (`GET /api/v1/app/updates`). */
export interface ServerApk {
  name: string;
  version: string;
  flavor: string;
  prerelease: boolean;
  size: number;
  sha256: string;
}

/**
 * Wählt aus dem Angebot des eigenen Servers das neueste Update für diese App-Variante. `offered` sagt, ob der Server
 * für die Variante überhaupt etwas bereithält (auch nichts Neueres): Dann ist er die Quelle und GitHub bleibt außen vor.
 * Der Download-Pfad ist immer der Server selbst (`origin`).
 */
export function pickServerUpdate(
  list: ServerApk[],
  current: string,
  options: { beta: boolean; flavor: string; origin: string },
): { offered: boolean; info: UpdateInfo | null } {
  const mine = list.filter((a) => a.flavor === options.flavor && parseVersion(a.version));
  let best: { apk: ServerApk; version: Version } | null = null;
  for (const apk of mine) {
    if ((apk.prerelease || isPrerelease(apk.version)) && !options.beta) continue;
    const version = parseVersion(apk.version);
    if (!version || !isNewer(apk.version, current)) continue;
    if (!best || compareVersions(version, best.version) > 0) best = { apk, version };
  }
  if (!best) return { offered: mine.length > 0, info: null };
  const { apk } = best;
  return {
    offered: true,
    info: {
      source: 'server',
      version: apk.version,
      prerelease: isPrerelease(apk.version),
      pageUrl: null,
      notes: [],
      asset: {
        name: apk.name,
        url: `${options.origin}/api/v1/app/updates/${encodeURIComponent(apk.name)}`,
        size: apk.size,
        sha256: shaOf(`sha256:${apk.sha256}`),
      },
      sumsUrl: null,
    },
  };
}
