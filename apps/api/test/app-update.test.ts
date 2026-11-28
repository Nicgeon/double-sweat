import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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

describe('App-Update: Hochladen durch die Release-Pipeline', () => {
  const TOKEN = 'a'.repeat(40);
  /** Eine gültig beginnende APK (ZIP-Anfang) mit der angegebenen Größe. */
  const apk = (size = 2000, fill = 7) =>
    Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(size - 4, fill)]);

  function uploadServer(extra: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'ds-upload-'));
    const env = createTestEnv({ env: { APP_UPDATE_DIR: dir, APP_UPDATE_TOKEN: TOKEN, ...extra } });
    const put = (
      name: string,
      body: Buffer | string,
      headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` },
    ) =>
      env.app.request(`/api/v1/app/updates/${name}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/vnd.android.package-archive', ...headers },
        body: typeof body === 'string' ? body : new Uint8Array(body),
      });
    return { dir, env, put };
  }

  it('nimmt eine APK mit dem Token an, sie ist danach in der Liste und ladbar', async () => {
    const { dir, env, put } = uploadServer();
    const content = apk(5000);
    const res = await put('double-sweat-0.3.0-fcm.apk', content, {
      authorization: `Bearer ${TOKEN}`,
      'x-checksum-sha256': sha(content),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { apk: unknown }).apk).toEqual({
      name: 'double-sweat-0.3.0-fcm.apk',
      version: '0.3.0',
      flavor: 'fcm',
      prerelease: false,
      size: 5000,
      sha256: sha(content),
    });
    const { anna } = await createCouple(env);
    expect((await anna.get('/app/updates')).body.updates).toHaveLength(1);
    const download = await anna.get('/app/updates/double-sweat-0.3.0-fcm.apk');
    expect(Buffer.compare(download.body as Buffer, content)).toBe(0);
    // Keine Zwischendatei bleibt liegen
    expect(readdirSync(dir)).toEqual(['double-sweat-0.3.0-fcm.apk']);
  });

  it('ohne Token in der Konfiguration gibt es die Route nicht', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-upload-'));
    const env = createTestEnv({ env: { APP_UPDATE_DIR: dir } });
    const res = await env.app.request('/api/v1/app/updates/double-sweat-0.3.0.apk', {
      method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: new Uint8Array(apk()),
    });
    expect(res.status).toBe(404);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('lehnt ein fehlendes oder falsches Token ab, auch das Token eines Nutzers', async () => {
    const { dir, env, put } = uploadServer();
    const name = 'double-sweat-0.3.0.apk';
    expect((await put(name, apk(), {})).status).toBe(401);
    expect((await put(name, apk(), { authorization: 'Bearer falsch' })).status).toBe(401);
    expect((await put(name, apk(), { authorization: `Bearer ${TOKEN}x` })).status).toBe(401);
    expect((await put(name, apk(), { authorization: TOKEN })).status).toBe(401);
    // Ein angemeldeter Nutzer darf nicht hochladen (nur wer das Token kennt)
    const { anna } = await createCouple(env);
    const asUser = await anna.request('PUT', `/app/updates/${name}`, undefined);
    expect(asUser.status).toBe(401);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('nimmt nur die Dateinamen des Release-Workflows an', async () => {
    const { dir, put } = uploadServer();
    for (const name of [
      'readme.txt',
      'double-sweat-0.3.apk',
      '..%2Fdouble-sweat-0.3.0.apk',
      'double-sweat-0.3.0.apk.part',
      'x.apk',
    ]) {
      const res = await put(name, apk());
      expect([400, 404], name).toContain(res.status);
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it('lehnt Dateien ab, die keine APK sind, leere und solche mit falscher Prüfsumme; es bleibt nichts zurück', async () => {
    const { dir, put } = uploadServer();
    const name = 'double-sweat-0.3.0.apk';
    expect((await put(name, 'das ist keine APK')).status).toBe(400);
    expect((await put(name, '')).status).toBe(400);
    const wrong = await put(name, apk(), {
      authorization: `Bearer ${TOKEN}`,
      'x-checksum-sha256': 'ab'.repeat(32),
    });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe(
      'checksum_mismatch',
    );
    expect(readdirSync(dir)).toEqual([]);
  });

  it('begrenzt die Größe (APP_UPDATE_MAX_MB), auch ohne Angabe der Länge', async () => {
    const { dir, put } = uploadServer({ APP_UPDATE_MAX_MB: '1' });
    const res = await put('double-sweat-0.3.0.apk', apk(1024 * 1024 + 10));
    expect(res.status).toBe(413);
    expect(readdirSync(dir)).toEqual([]);
    expect((await put('double-sweat-0.3.0.apk', apk(1024 * 1024 - 10))).status).toBe(201);
  });

  it('eine bestehende Datei wird atomar ersetzt (erneuter Lauf der Pipeline)', async () => {
    const { dir, put } = uploadServer();
    const name = 'double-sweat-0.3.0.apk';
    await put(name, apk(3000, 1));
    const second = apk(3500, 2);
    expect((await put(name, second)).status).toBe(201);
    expect(readdirSync(dir)).toEqual([name]);
    expect(Buffer.compare(readFileSync(join(dir, name)), second)).toBe(0);
  });

  it('behält je Variante nur die neuesten Versionen (APP_UPDATE_KEEP)', async () => {
    const { dir, put } = uploadServer({ APP_UPDATE_KEEP: '2' });
    for (const v of ['0.2.0', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0']) {
      expect((await put(`double-sweat-${v}.apk`, apk(2000 + v.length))).status).toBe(201);
    }
    await put('double-sweat-0.2.0-fcm.apk', apk(3000));
    expect(readdirSync(dir).sort()).toEqual([
      'double-sweat-0.2.0-fcm.apk', // die einzige FCM-Datei zählt für sich
      'double-sweat-0.3.0-rc.2.apk',
      'double-sweat-0.3.0.apk',
    ]);
    expect(existsSync(join(dir, 'double-sweat-0.2.0.apk'))).toBe(false);
  });

  it('das Token muss mindestens 32 Zeichen haben', () => {
    expect(() => createTestEnv({ env: { APP_UPDATE_TOKEN: 'zu-kurz' } })).toThrow(
      /APP_UPDATE_TOKEN/,
    );
  });

  it('zählt Versuche pro Adresse: nach zu vielen kommt 429, auch bei falschem Token', async () => {
    const { put } = uploadServer();
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (await put('double-sweat-0.3.0.apk', apk(), { authorization: 'Bearer falsch' }))
        .status;
    }
    expect(last).toBe(429);
  });
});
