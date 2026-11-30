import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { notifications, pushSubscriptions, users } from '../../db/schema.js';
import { AppError, badRequest } from '../../util/errors.js';
import { compareSemVer, parseSemVer } from '../../util/semver.js';
import { parsePrefs } from '../notifications/prefs.js';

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
export function parseName(name: string): { version: string; flavor: 'foss' | 'fcm' } | null {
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

/** Der Anfang jeder APK (sie ist ein ZIP-Archiv). */
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** Unfertige Uploads, die so lange liegen, gelten als abgebrochen und werden aufgeräumt. */
const STALE_PART_MS = 60 * 60 * 1000;

function removeQuietly(path: string) {
  try {
    unlinkSync(path);
  } catch {
    /* schon weg oder nicht löschbar (etwa von Hand als root hineinkopiert) */
  }
}

/** Löscht alte Versionen: je Variante bleiben die `keep` neuesten. Gibt die gelöschten Namen zurück. */
export function pruneApks(dir: string, keep: number): string[] {
  const removed: string[] = [];
  const seen = { foss: 0, fcm: 0 };
  for (const apk of listApks(dir)) {
    seen[apk.flavor] += 1;
    if (seen[apk.flavor] <= keep) continue;
    removeQuietly(join(dir, apk.name));
    hashes.delete(join(dir, apk.name));
    removed.push(apk.name);
  }
  return removed;
}

/**
 * Nimmt eine hochgeladene APK an: streamt sie in eine Zwischendatei, prüft Größe, ZIP-Anfang und (falls angegeben) die
 * SHA-256-Prüfsumme und legt sie erst dann unter ihrem Namen ab (atomar: ein Download sieht nie eine halbe Datei).
 * Danach löscht der Server alte Versionen. Dass es wirklich die richtige App ist, prüft erst die Android-App selbst
 * (Paket und Signaturschlüssel), der Server muss ihr nicht vertrauen und sie ihm nicht.
 */
export async function saveApk(
  dir: string,
  name: string,
  body: ReadableStream<Uint8Array>,
  options: { maxBytes: number; keep: number; sha256?: string },
): Promise<ServerApk> {
  if (!parseName(name)) {
    throw badRequest('invalid_name', 'Ungültiger Dateiname für ein Update');
  }
  ensureUpdateDir(dir);
  // Zwischendateien fangen nicht mit "double-sweat-" an und sind für die Liste unsichtbar
  try {
    for (const entry of readdirSync(dir)) {
      if (!entry.startsWith('.') || !entry.endsWith('.part')) continue;
      if (Date.now() - statSync(join(dir, entry)).mtimeMs > STALE_PART_MS)
        removeQuietly(join(dir, entry));
    }
  } catch {
    /* Aufräumen ist Zugabe */
  }

  const temp = join(dir, `.${randomUUID()}.part`);
  const hash = createHash('sha256');
  let size = 0;
  let head = Buffer.alloc(0);
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > options.maxBytes) {
        callback(new AppError(413, 'payload_too_large', 'Anfrage zu groß'));
        return;
      }
      if (head.length < ZIP_MAGIC.length) {
        head = Buffer.concat([head, chunk.subarray(0, ZIP_MAGIC.length - head.length)]);
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(body as never),
      counter,
      createWriteStream(temp, { mode: 0o644 }),
    );
    if (size === 0 || !head.equals(ZIP_MAGIC)) {
      throw badRequest('not_an_apk', 'Die Datei ist keine APK');
    }
    const sha256 = hash.digest('hex');
    if (options.sha256 && options.sha256.toLowerCase() !== sha256) {
      throw badRequest('checksum_mismatch', 'Die Prüfsumme der Datei stimmt nicht');
    }
    renameSync(temp, join(dir, name));
  } catch (e) {
    removeQuietly(temp);
    throw e;
  }
  pruneApks(dir, options.keep);
  const saved = listApks(dir).find((a) => a.name === name);
  if (!saved) throw new AppError(500, 'internal', 'Die Datei lässt sich nicht speichern');
  return saved;
}

/**
 * Sagt den Nutzern der Android-App Bescheid, dass es eine neue Version gibt: Mitteilung im Postfach und Push, einmal je
 * Version und Person (die zweite Variante derselben Version und ein erneuter Lauf der Pipeline melden nichts noch einmal).
 * Empfänger sind Konten mit Push über UnifiedPush oder FCM, also mit der App; Browser-Nutzer brauchen keine APK.
 * Stabile Versionen gehen an alle, die die Einstellung "update" nicht abgeschaltet haben, Vorabversionen nur an die, die
 * "updateBeta" eingeschaltet haben (sie bekommen sonst nicht einmal einen Postfach-Eintrag). Gibt die Zahl der
 * benachrichtigten Personen zurück.
 */
export function announceApk(ctx: AppContext, apk: ServerApk): number {
  const type = apk.prerelease ? 'app_update_beta' : 'app_update';
  const setting = apk.prerelease ? 'updateBeta' : 'update';
  const recipients = ctx.db
    .selectDistinct({ id: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.provider, ['unifiedpush', 'fcm']))
    .all();
  let sent = 0;
  for (const { id } of recipients) {
    const user = ctx.db
      .select({ notifyPrefs: users.notifyPrefs })
      .from(users)
      .where(eq(users.id, id))
      .get();
    if (!parsePrefs(user?.notifyPrefs)[setting]) continue;
    const already = ctx.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, id),
          inArray(notifications.type, ['app_update', 'app_update_beta']),
          sql`json_extract(${notifications.dataJson}, '$.version') = ${apk.version}`,
        ),
      )
      .get();
    if (already) continue;
    ctx.push.notify(id, {
      type,
      params: { version: apk.version },
      data: { version: apk.version },
    });
    sent += 1;
  }
  return sent;
}
