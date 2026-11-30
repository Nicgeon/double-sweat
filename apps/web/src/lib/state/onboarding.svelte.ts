import { api, unwrap } from '#lib/api/client.ts';
import { NATIVE } from '#lib/native/flag.ts';
import { pushActive } from '#lib/util/push.ts';
import { type SetupStep, setupSteps } from '#lib/util/setup.ts';
import { healthStore } from './health.svelte.ts';

const KEY = 'ds_device_setup';

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Einrichtung eines Geräts: In der Android-App fragt die App nach einer frischen Installation einmal nach Mitteilungen
 * und Health Connect. Der Vermerk liegt im Speicher der App und verschwindet mit der Installation (er gehört dem Gerät,
 * nicht dem Konto: Wer sich auf demselben Gerät mit einem anderen Konto anmeldet, wird nicht noch einmal gefragt).
 */
class Onboarding {
  /** Auf diesem Gerät eingerichtet oder bewusst übersprungen */
  done = $state(read());
  /** Die offenen Schritte; null, solange noch geprüft wird */
  steps = $state<SetupStep[] | null>(null);

  get needed(): boolean {
    return NATIVE && !this.done;
  }

  /** Ermittelt, was auf diesem Gerät noch zu tun ist. Ist nichts offen, gilt die Einrichtung als erledigt. */
  async plan(): Promise<void> {
    const [active, offered] = await Promise.all([
      pushActive().catch(() => false),
      // Bietet der Server weder UnifiedPush noch FCM an, scheitert der Schritt nur; wer ihn nicht fragen kann, fragt ihn
      api
        .GET('/api/v1/push/config')
        .then((res) => {
          const config = unwrap(res);
          return config.unifiedpush.enabled || config.fcm.enabled;
        })
        .catch(() => true),
      healthStore.refresh(),
    ]);
    const steps = setupSteps({
      pushActive: active,
      pushOffered: offered,
      healthAvailability: healthStore.availability,
      healthOn: healthStore.enabled && healthStore.granted,
    });
    this.steps = steps;
    if (steps.length === 0) this.finish();
  }

  /** Die Einrichtung ist abgeschlossen (alles eingerichtet oder bewusst übersprungen). */
  finish(): void {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* nicht kritisch: dann fragt die App beim nächsten Start noch einmal */
    }
    this.done = true;
  }
}

export const onboarding = new Onboarding();
