import { WebPlugin } from '@capacitor/core';
import { ALLOW_HTTP } from './flag.ts';
import type { AppUpdateInfo, AppUpdatePlugin } from './plugins.ts';

/** Vorgabe der Tests im Browser (nur im Testbuild): so verhält sich das Update dort. */
export interface UpdateFake {
  supported?: boolean;
  version?: string;
  flavor?: string;
  canInstall?: boolean;
  /** Der Download scheitert mit diesem Code */
  failWith?: string;
  /** Aufrufe, die die Oberfläche gemacht hat (für die Tests) */
  downloads?: { url: string; name: string; sha256?: string; sumsUrl?: string; bearer?: string }[];
  installs?: number;
  settings?: number;
  cancels?: number;
}

declare global {
  interface Window {
    __dsUpdateFake?: UpdateFake;
  }
}

/** Im Browser gibt es kein Update der App; im Testbuild lässt es sich über `window.__dsUpdateFake` vorspielen. */
export class AppUpdateWeb extends WebPlugin implements AppUpdatePlugin {
  private fake(): UpdateFake | undefined {
    return ALLOW_HTTP ? window.__dsUpdateFake : undefined;
  }

  async info(): Promise<AppUpdateInfo> {
    const f = this.fake();
    return {
      supported: !!f && f.supported !== false,
      version: f?.version ?? '0.0.0',
      flavor: f?.flavor ?? 'foss',
      canInstall: f?.canInstall ?? true,
    };
  }

  async download(options: {
    url: string;
    name: string;
    sha256?: string;
    sumsUrl?: string;
    bearer?: string;
  }) {
    const f = this.fake();
    if (!f) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    f.downloads = [...(f.downloads ?? []), options];
    for (const bytes of [1_000_000, 3_000_000, 5_000_000]) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      await this.notifyListeners('progress', { bytes, total: 5_000_000 });
    }
    if (f.failWith) throw Object.assign(new Error(f.failWith), { code: f.failWith });
    return { bytes: 5_000_000, sha256: options.sha256 ?? '' };
  }

  async cancel() {
    const f = this.fake();
    if (f) f.cancels = (f.cancels ?? 0) + 1;
  }

  async install() {
    const f = this.fake();
    if (!f) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    if (f.canInstall === false) return { started: false, needsPermission: true };
    f.installs = (f.installs ?? 0) + 1;
    return { started: true, needsPermission: false };
  }

  async openInstallSettings() {
    const f = this.fake();
    if (f) f.settings = (f.settings ?? 0) + 1;
  }
}
