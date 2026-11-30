import type { HealthAvailability } from '#lib/native/plugins.ts';

/** Die Schritte der Einrichtung auf einem frisch installierten Gerät (Android-App). */
export type SetupStep = 'notifications' | 'health';

/**
 * Welche Schritte sind auf diesem Gerät noch offen? Was schon eingerichtet ist (etwa nach einem App-Update, auf einem Gerät,
 * das längst Mitteilungen bekommt), wird nicht noch einmal gefragt; ebenso nichts, was auf diesem Gerät oder Server gar
 * nicht geht.
 */
export function setupSteps(state: {
  /** Mitteilungen sind auf diesem Gerät schon eingeschaltet */
  pushActive: boolean;
  /** Der Server bietet überhaupt Push für die App an (UnifiedPush oder FCM) */
  pushOffered: boolean;
  healthAvailability: HealthAvailability | null;
  /** Health Connect ist in der App eingeschaltet und erlaubt */
  healthOn: boolean;
}): SetupStep[] {
  const steps: SetupStep[] = [];
  if (!state.pushActive && state.pushOffered) steps.push('notifications');
  // Fehlt Health Connect auf dem Gerät ("unavailable") oder gibt es es nicht ("unsupported"), gibt es nichts zu verbinden
  const healthPossible =
    state.healthAvailability === 'available' || state.healthAvailability === 'update_required';
  if (healthPossible && !state.healthOn) steps.push('health');
  return steps;
}

/** Ein Einladungscode, wie er getippt wird (Klein- und Großschreibung, mit oder ohne Striche), in die Schreibweise XXXX-XXXX-XXXX-XXXX. */
export function normalizeInviteCode(input: string): string {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return raw.length === 16 ? (raw.match(/.{4}/g) ?? []).join('-') : raw;
}
