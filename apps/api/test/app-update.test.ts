import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCouple, createTestEnv } from './helpers.js';

/** Ein Server mit einem Update-Ordner, in dem die angegebenen Dateien liegen (Name → Inhalt). */
function serverWith(files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), 'ds-update-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return { dir, env: createTestEnv({ env: { APP_UPDATE_DIR: dir } }) };
}

const sha = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

describe('App-Update vom Server', () => {
  it('braucht eine Anmeldung, für die Liste und für den Download', async () => {
    const { env } = serverWith({ 'double-sweat-0.3.0.apk': 'apk' });
    const anonymous = env.client();
    expect((await anonymous.get('/app/updates')).status).toBe(401);
    expect((await anonymous.get('/app/updates/double-sweat-0.3.0.apk')).status).toBe(401);
  });

  it('bietet nur gültige Dateien an, die neueste Version zuerst, mit Größe und Prüfsumme', async () => {
    const { dir, env } = serverWith({
      'double-sweat-0.3.0.apk': 'standard 0.3.0',
      'double-sweat-0.3.0-fcm.apk': 'fcm 0.3.0',
      'double-sweat-0.3.0-rc.2.apk': 'rc 2',
      'double-sweat-0.10.0.apk': 'zehn',
      // alles Folgende ist kein Update dieser App und bleibt unsichtbar
      'readme.txt': 'hallo',
      'double-sweat-0.3.apk': 'zu kurz',
      'double-sweat-0.3.0.apk.part': 'halb',
      'double-sweat-1.0.0.apk': '', // leer
      'Double-Sweat-2.0.0.apk': 'groß geschrieben',
      'double-sweat-3.0.0-fcm-x.apk': 'falscher Zusatz',
    });
    mkdirSync(join(dir, 'double-sweat-9.9.9.apk')); // ein Ordner mit APK-Namen
    const { anna } = await createCouple(env);
    const res = await anna.get('/app/updates');
    expect(res.status).toBe(200);
    expect(res.body.updates).toEqual([
      {
        name: 'double-sweat-0.10.0.apk',
        version: '0.10.0',
        flavor: 'foss',
        prerelease: false,
        size: 4,
        sha256: sha('zehn'),
      },
      {
        name: 'double-sweat-0.3.0.apk',
        version: '0.3.0',
        flavor: 'foss',
        prerelease: false,
        size: 14,
        sha256: sha('standard 0.3.0'),
      },
      {
        name: 'double-sweat-0.3.0-fcm.apk',
        version: '0.3.0',
        flavor: 'fcm',
        prerelease: false,
        size: 9,
        sha256: sha('fcm 0.3.0'),
      },
      {
        name: 'double-sweat-0.3.0-rc.2.apk',
        version: '0.3.0-rc.2',
        flavor: 'foss',
        prerelease: true,
        size: 4,
        sha256: sha('rc 2'),
      },
    ]);
  });

  it('die Prüfsumme folgt der Datei, wenn sie ersetzt wird', async () => {
    const { dir, env } = serverWith({ 'double-sweat-0.3.0.apk': 'alt' });
    const { anna } = await createCouple(env);
    expect((await anna.get('/app/updates')).body.updates[0].sha256).toBe(sha('alt'));
    writeFileSync(join(dir, 'double-sweat-0.3.0.apk'), 'neuer Inhalt');
    const after = (await anna.get('/app/updates')).body.updates[0];
    expect(after.sha256).toBe(sha('neuer Inhalt'));
    expect(after.size).toBe(12);
  });

  it('liefert die Datei unverändert und ohne Zwischenspeicher aus', async () => {
    const content = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 31) % 256));
    const { env } = serverWith({ 'double-sweat-0.3.0-fcm.apk': content });
    const { ben } = await createCouple(env);
    const res = await ben.get('/app/updates/double-sweat-0.3.0-fcm.apk');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-length')).toBe('5000');
    expect(res.headers.get('content-disposition')).toContain('double-sweat-0.3.0-fcm.apk');
    expect(Buffer.compare(res.body as Buffer, content)).toBe(0);
  });

  it('gibt nur Namen aus der Liste heraus: nichts anderes aus dem Ordner, nichts aus anderen Ordnern', async () => {
    const { dir, env } = serverWith({
      'double-sweat-0.3.0.apk': 'apk',
      'geheim.txt': 'nicht für dich',
    });
    writeFileSync(join(dir, '..', 'double-sweat-7.0.0.apk'), 'außerhalb');
    const { anna } = await createCouple(env);
    for (const name of [
      'geheim.txt',
      '..%2Fdouble-sweat-7.0.0.apk',
      '%2e%2e%2fdouble-sweat-7.0.0.apk',
      'double-sweat-0.4.0.apk',
      'double-sweat-0.3.0.apk.part',
    ]) {
      expect((await anna.get(`/app/updates/${name}`)).status, name).toBe(404);
    }
  });

  it('ohne Ordner oder ohne Dateien ist die Liste leer', async () => {
    const empty = serverWith({});
    expect((await (await createCouple(empty.env)).anna.get('/app/updates')).body.updates).toEqual(
      [],
    );
    const missing = createTestEnv({
      env: { APP_UPDATE_DIR: join(tmpdir(), 'ds-gibt-es-nicht', String(Date.now())) },
    });
    const res = await (await createCouple(missing)).anna.get('/app/updates');
    expect(res.status).toBe(200);
    expect(res.body.updates).toEqual([]);
  });

  it('der Standardordner liegt im Datenordner', () => {
    const env = createTestEnv();
    expect(env.config.appUpdateDir).toBe(join(env.config.dataDir, 'app-update'));
  });

  it('begrenzt die Downloads pro Konto', async () => {
    const { env } = serverWith({ 'double-sweat-0.3.0.apk': 'apk' });
    const { anna, ben } = await createCouple(env);
    for (let i = 0; i < 20; i++) {
      expect((await anna.get('/app/updates/double-sweat-0.3.0.apk')).status).toBe(200);
    }
    const limited = await anna.get('/app/updates/double-sweat-0.3.0.apk');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeDefined();
    // Die Liste und andere Konten sind davon nicht betroffen
    expect((await anna.get('/app/updates')).status).toBe(200);
    expect((await ben.get('/app/updates/double-sweat-0.3.0.apk')).status).toBe(200);
  });
});
