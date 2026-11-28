import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compareSemVer, parseSemVer } from '../../util/semver.js';

/** Eine APK im Update-Ordner des Servers, so wie die App sie zur Auswahl bekommt. */
export interface ServerApk {
  /** Dateiname, wie ihn der Release-Workflow vergibt ("double-sweat-0.3.0.apk", mit FCM "…-fcm.apk") */
  name: string;
  version: string;
  /** `foss` (Standard-Variante) oder `fcm` */
  flavor: 'foss' | 'fcm';
  prerelease: boolean;
  size: number;
  /** SHA-256 der Datei (hex), vom Server selbst berechnet */
  sha256: string;
}

/** Liest "double-sweat-<Version>[-fcm].apk"; nur diese Schreibweise wird angeboten, alles andere im Ordner bleibt unsichtbar. */
function parseName(name: string): { version: string; flavor: 'foss' | 'fcm' } | null {
  const m = /^double-sweat-(.+)\.apk$/.exec(name);
  if (!m?.[1]) return null;
  const fcm = m[1].endsWith('-fcm');
  const version = fcm ? m[1].slice(0, -'-fcm'.length) : m[1];
  // Die strenge Prüfung der Version erlaubt nur Ziffern, Buchstaben, Punkt und Bindestrich: nie einen Pfad
  const valid = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(version) && parseSemVer(version);
  return valid ? { version, flavor: fcm ? 'fcm' : 'foss' } : null;
}

/** Eine App ist rund 5 MB groß; was weit darüber liegt, ist keine App von uns (und die App lädt nie mehr als 150 MB). */
export const MAX_APK_BYTES = 150 * 1024 * 1024;

/** Die Prüfsumme muss nicht bei jeder Anfrage neu berechnet werden: solange Größe und Zeit gleich bleiben, gilt sie. */
const hashes = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

/** Legt den Update-Ordner an (damit `docker compose cp` dort hinein kopieren kann). Scheitert nie am Start. */
export function ensureUpdateDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o755 });
  } catch {
    /* Ohne Ordner gibt es eben keine Updates vom Server */
  }
}

/** Alle gültigen APKs im Ordner, die neueste Version zuerst (bei gleicher Version die Standard-Variante vor FCM). */
export function listApks(dir: string): ServerApk[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const found: ServerApk[] = [];
  for (const name of names) {
    const parsed = parseName(name);
    if (!parsed) continue;
    const path = join(dir, name);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_APK_BYTES) continue;
    let cached = hashes.get(path);
    if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
      try {
        cached = {
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        };
      } catch {
        continue;
      }
      hashes.set(path, cached);
    }
    found.push({
      name,
      version: parsed.version,
      flavor: parsed.flavor,
      prerelease: parsed.version.includes('-'),
      size: stat.size,
      sha256: cached.sha256,
    });
  }
  return found.sort((a, b) => {
    const byVersion = compareSemVer(
      parseSemVer(b.version) as NonNullable<ReturnType<typeof parseSemVer>>,
      parseSemVer(a.version) as NonNullable<ReturnType<typeof parseSemVer>>,
    );
    if (byVersion !== 0) return byVersion;
    return a.flavor === b.flavor ? 0 : a.flavor === 'foss' ? -1 : 1;
  });
}

/** Öffnet eine angebotene APK zum Streamen. Nur Namen aus der Liste: so führt kein Name aus dem Ordner heraus. */
export function openApk(
  dir: string,
  name: string,
): { stream: NodeJS.ReadableStream; apk: ServerApk } | null {
  const apk = listApks(dir).find((a) => a.name === name);
  if (!apk) return null;
  return { stream: createReadStream(join(dir, apk.name)), apk };
}
