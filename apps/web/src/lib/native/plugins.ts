import { type PluginListenerHandle, registerPlugin } from '@capacitor/core';

/** Verschlüsselter Schlüssel-Wert-Speicher (Android Keystore). Im Browser (nur Tests) localStorage. */
export interface SecureStorePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

export const SecureStore = registerPlugin<SecureStorePlugin>('SecureStore', {
  web: () => import('./secure-store.web.ts').then((m) => new m.SecureStoreWeb()),
});

export interface PushDistributor {
  id: string;
  label: string;
  /** Erklärung unter dem Namen in der Auswahl (z. B. wohin die Nachrichten laufen) */
  hint?: string;
}

export interface PushRegistration {
  /** Adresse, an die der Server Nachrichten schickt (Endpunkt des Verteilers) */
  endpoint: string;
  /** Schlüssel für die Verschlüsselung nach RFC 8291 (Base64url); fehlen, wenn der Verteiler keine liefert */
  p256dh?: string;
  auth?: string;
}

/** UnifiedPush-Anbindung (Kotlin, Connector 3.x). Im Browser nicht verfügbar. */
export interface UnifiedPushPlugin {
  getDistributors(): Promise<{ distributors: PushDistributor[]; current: string | null }>;
  /** Registriert bei einem Verteiler; die Antwort kommt als Endpunkt. */
  register(options: { distributor?: string }): Promise<PushRegistration>;
  unregister(): Promise<void>;
  /** Zuletzt vom Verteiler gemeldeter Endpunkt, falls registriert */
  current(): Promise<{ registration: PushRegistration | null }>;
  /** Fragt die Erlaubnis für Benachrichtigungen ab (Android 13+) */
  requestNotificationPermission(): Promise<{ granted: boolean }>;
}

export const UnifiedPush = registerPlugin<UnifiedPushPlugin>('UnifiedPush', {
  web: () => import('./unified-push.web.ts').then((m) => new m.UnifiedPushWeb()),
});

/** Firebase Cloud Messaging für Geräte ohne UnifiedPush. Nur im Build mit FCM vorhanden (sonst "nicht verfügbar"). */
export interface FcmPlugin {
  /** Gibt es FCM in diesem Build und die Google Play-Dienste auf dem Gerät? */
  isAvailable(): Promise<{ available: boolean }>;
  /** Holt das Token und erzeugt das Schlüsselpaar für die Ende-zu-Ende-Verschlüsselung (endpoint = FCM-Token). */
  register(): Promise<PushRegistration>;
  unregister(): Promise<void>;
  current(): Promise<{ registration: PushRegistration | null }>;
}

export const Fcm = registerPlugin<FcmPlugin>('Fcm', {
  web: () => import('./fcm.web.ts').then((m) => new m.FcmWeb()),
});

/** Startbildschirm-Widgets (Kotlin). Die Oberfläche schreibt den Stand (JSON), das Widget zeigt ihn an. */
export interface WidgetPlugin {
  update(options: { snapshot: string }): Promise<void>;
  clear(): Promise<void>;
}

export const Widget = registerPlugin<WidgetPlugin>('Widget', {
  web: () => import('./widget.web.ts').then((m) => new m.WidgetWeb()),
});

/** Ob und wie sich Health Connect nutzen lässt. `unsupported`: nicht in der Android-App (Browser). */
export type HealthAvailability = 'available' | 'update_required' | 'unavailable' | 'unsupported';

/** Ein Training aus Health Connect, schon der Sportart der App zugeordnet. */
export interface HealthSession {
  /** Kennung des Eintrags in Health Connect (nur auf dem Gerät, um Gelesenes nicht doppelt vorzuschlagen) */
  id: string;
  tag: 'kraft' | 'cardio' | 'laufen' | 'rad' | 'schwimmen' | 'yoga' | 'sonstiges';
  startMs: number;
  endMs: number;
  minutes: number;
}

/** Health Connect (Kotlin): liest nur Trainingseinheiten der letzten 24 Stunden, nur auf dem Gerät. */
export interface HealthConnectPlugin {
  status(): Promise<{ availability: HealthAvailability; granted: boolean }>;
  /** Fragt die Leseerlaubnis für Trainings ab (Fenster von Health Connect). */
  requestPermission(): Promise<{ granted: boolean }>;
  recentSessions(): Promise<{ granted: boolean; sessions: HealthSession[] }>;
  /** Öffnet Health Connect (Zugriff für Apps, Daten). */
  openSettings(): Promise<void>;
  /** Öffnet die Seite von Health Connect im Play Store (Android bis 13 oder zum Aktualisieren). */
  openStore(): Promise<void>;
}

export const HealthConnect = registerPlugin<HealthConnectPlugin>('HealthConnect', {
  web: () => import('./health.web.ts').then((m) => new m.HealthConnectWeb()),
});

/** Angaben der installierten App zum Update. */
export interface AppUpdateInfo {
  /** Nein im Debug-Build (anderes Paket als das Release) und im Browser */
  supported: boolean;
  /** Versionsname der installierten App ("0.3.0") */
  version: string;
  /** Welche Variante: "foss" oder "fcm" (bestimmt, welche Release-Datei passt) */
  flavor: string;
  /** Darf die App Pakete installieren (Einstellung "Unbekannte Apps installieren")? */
  canInstall: boolean;
}

/**
 * Update der App (Kotlin): lädt die APK eines GitHub-Releases, prüft Prüfsumme, Paket und Signatur und übergibt sie dem
 * Installer von Android. Was es Neues gibt, fragt die Oberfläche selbst bei GitHub ab. Fehler kommen mit einem `code`
 * (checksum, wrong_signer, network, …), den die Oberfläche erklärt.
 */
export interface AppUpdatePlugin {
  info(): Promise<AppUpdateInfo>;
  download(options: {
    url: string;
    /** Dateiname im Release, wie ihn der Workflow vergibt */
    name: string;
    /** SHA-256 aus den Angaben von GitHub oder des Servers; fehlt sie, gilt `sumsUrl` */
    sha256?: string;
    sumsUrl?: string;
    /**
     * Zugangstoken für einen Download vom eigenen Server (dann ist `url` dessen Adresse, ohne Weiterleitungen, und die
     * Prüfsumme Pflicht). Ohne Token darf nur von GitHub geladen werden.
     */
    bearer?: string;
  }): Promise<{ bytes: number; sha256: string }>;
  cancel(): Promise<void>;
  install(): Promise<{ started: boolean; needsPermission: boolean }>;
  openInstallSettings(): Promise<void>;
  addListener(
    event: 'progress',
    listener: (progress: { bytes: number; total: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate', {
  web: () => import('./app-update.web.ts').then((m) => new m.AppUpdateWeb()),
});
