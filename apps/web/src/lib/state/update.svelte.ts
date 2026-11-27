import { ALLOW_HTTP, NATIVE } from '#lib/native/flag.ts';
import { AppUpdate, type AppUpdateInfo } from '#lib/native/plugins.ts';
import { APP_VERSION, SOURCE_URL } from '#lib/util/source.ts';
import {
  type GithubRelease,
  isNewer,
  isPrerelease,
  pickUpdate,
  releasesUrl,
  repoOf,
  type UpdateInfo,
} from '#lib/util/update.ts';

const AUTO = 'ds_update_auto';
const BETA = 'ds_update_beta';
const LAST = 'ds_update_last';
const FOUND = 'ds_update_found';

/** So selten fragt die App von selbst bei GitHub nach. */
const AUTO_INTERVAL_MS = 24 * 3600_000;
/** Und so lange wartet sie nach dem Start, damit die Anzeige zuerst fertig wird. */
const AUTO_DELAY_MS = 3000;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* nicht kritisch */
  }
}

export type UpdateStatus = 'idle' | 'checking' | 'current' | 'available' | 'failed';
export type UpdatePhase = 'idle' | 'downloading' | 'installing' | 'permission' | 'failed';

/** Der Code, mit dem das Plugin einen Fehler meldet (checksum, network, …); sonst "other". */
function codeOf(e: unknown): string {
  const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
  return code || 'other';
}

/**
 * Update der Android-App: fragt GitHub nach der neuesten Version, lädt die APK und startet die Installation.
 * Es wird nichts gesendet außer der Anfrage selbst; GitHub sieht dabei die IP-Adresse. Alles ist abschaltbar.
 */
class UpdateStore {
  /** Von selbst nachfragen (höchstens einmal am Tag, beim Start der App). */
  auto = $state(read(AUTO) !== '0');
  /** Auch Vorabversionen anbieten; ohne Wahl nur, wenn man selbst auf einer Vorabversion ist. */
  beta = $state(read(BETA) === null ? isPrerelease(APP_VERSION) : read(BETA) === '1');
  status = $state<UpdateStatus>('idle');
  info = $state<UpdateInfo | null>(null);
  checkedAt = $state<number | null>(Number(read(LAST)) || null);
  /** Neueste bekannte Version aus der letzten Prüfung, auch nach einem Neustart (für das Abzeichen). */
  private found = $state<string | null>(read(FOUND));
  /** Angaben der installierten App (aus dem Plugin) */
  native = $state<AppUpdateInfo | null>(null);
  phase = $state<UpdatePhase>('idle');
  bytes = $state(0);
  total = $state(0);
  /** Fehlercode von Prüfung oder Download */
  error = $state<string | null>(null);

  private nonce = 0;

  /** Die installierte Version, wie die App sie kennt. */
  get current(): string {
    return this.native?.version ?? APP_VERSION;
  }

  /** Gibt es eine neuere Version als die installierte? */
  get hasUpdate(): boolean {
    return NATIVE && !!this.found && isNewer(this.found, APP_VERSION);
  }

  get latest(): string | null {
    return this.info?.version ?? (this.hasUpdate ? this.found : null);
  }

  setAuto(on: boolean) {
    this.auto = on;
    write(AUTO, on ? '1' : '0');
  }

  setBeta(on: boolean) {
    this.beta = on;
    write(BETA, on ? '1' : '0');
    // Die Antwort der letzten Prüfung gilt für die andere Wahl nicht mehr
    this.info = null;
    this.status = 'idle';
    this.found = null;
    write(FOUND, null);
  }

  private async loadNative(): Promise<AppUpdateInfo> {
    this.native ??= await AppUpdate.info();
    return this.native;
  }

  /** Fragt GitHub nach der neuesten Version und merkt sich das Ergebnis. */
  async check(): Promise<void> {
    if (!NATIVE || this.status === 'checking') return;
    const repo = repoOf(SOURCE_URL);
    this.error = null;
    if (!repo) {
      this.status = 'failed';
      this.error = 'source';
      return;
    }
    this.status = 'checking';
    try {
      const native = await this.loadNative();
      // Der Debug-Build hat ein anderes Paket als das Release: nichts zu suchen, und GitHub erfährt nichts
      if (!native.supported) {
        this.status = 'idle';
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      let releases: GithubRelease[];
      try {
        const res = await fetch(releasesUrl(repo), {
          headers: { Accept: 'application/vnd.github+json' },
          credentials: 'omit',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: unknown = await res.json();
        if (!Array.isArray(body)) throw new Error('Antwort ohne Liste');
        releases = body as GithubRelease[];
      } finally {
        clearTimeout(timer);
      }
      this.info = pickUpdate(releases, this.current, { beta: this.beta, flavor: native.flavor });
      this.found = this.info?.version ?? null;
      write(FOUND, this.found);
      this.status = this.info ? 'available' : 'current';
      this.checkedAt = Date.now();
      write(LAST, String(this.checkedAt));
    } catch {
      this.status = 'failed';
      this.error = 'check';
    }
  }

  /**
   * Beim Start der App: höchstens einmal am Tag still nachfragen, wenn es nicht abgeschaltet ist. Im Testbuild nur,
   * wenn der Test das Update vorspielt (sonst gäbe jeder Test einen Netzfehler in der Konsole).
   */
  autoCheck(): () => void {
    const allowed =
      NATIVE &&
      this.auto &&
      (!ALLOW_HTTP || (typeof window !== 'undefined' && !!window.__dsUpdateFake));
    if (!allowed || (this.checkedAt && Date.now() - this.checkedAt < AUTO_INTERVAL_MS))
      return () => {};
    const timer = setTimeout(() => void this.check(), AUTO_DELAY_MS);
    return () => clearTimeout(timer);
  }

  /** Lädt die APK (mit Fortschritt), prüft sie und übergibt sie dem Installer. */
  async download(): Promise<void> {
    const info = this.info;
    if (!NATIVE || !info?.asset || this.phase === 'downloading') return;
    const mine = ++this.nonce;
    this.phase = 'downloading';
    this.error = null;
    this.bytes = 0;
    this.total = info.asset.size;
    const handle = await AppUpdate.addListener('progress', (p) => {
      if (mine !== this.nonce) return;
      this.bytes = p.bytes;
      if (p.total > 0) this.total = p.total;
    });
    try {
      await AppUpdate.download({
        url: info.asset.url,
        name: info.asset.name,
        sha256: info.asset.sha256 ?? undefined,
        sumsUrl: info.sumsUrl ?? undefined,
      });
      if (mine !== this.nonce) return;
      await this.install();
    } catch (e) {
      if (mine !== this.nonce) return;
      this.phase = codeOf(e) === 'cancelled' ? 'idle' : 'failed';
      this.error = codeOf(e) === 'cancelled' ? null : codeOf(e);
    } finally {
      void handle.remove();
    }
  }

  /** Startet den Installer mit der schon geladenen Datei (auch nach der Erlaubnis in den Einstellungen). */
  async install(): Promise<void> {
    try {
      const result = await AppUpdate.install();
      this.phase = result.needsPermission ? 'permission' : result.started ? 'installing' : 'failed';
      if (this.phase === 'failed') this.error = 'other';
    } catch (e) {
      this.phase = 'failed';
      this.error = codeOf(e);
    }
  }

  async openInstallSettings(): Promise<void> {
    await AppUpdate.openInstallSettings().catch(() => {});
  }

  cancel(): void {
    void AppUpdate.cancel().catch(() => {});
  }
}

export const updateStore = new UpdateStore();
