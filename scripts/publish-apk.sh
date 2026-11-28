#!/bin/sh
# Legt APK-Dateien im Update-Ordner deines Servers ab. Die Android-App bietet sie dann unter "Profil → App-Update"
# an und lädt sie von deinem Server (nur für Angemeldete); GitHub ist dafür nicht nötig. Besonders praktisch für die
# FCM-Variante, die nicht öffentlich am Release hängt.
#
#   ./scripts/publish-apk.sh apps/android/dist/double-sweat-0.3.0-fcm.apk [weitere.apk …]
#
# Der Dateiname muss der des Release-Workflows sein (double-sweat-<Version>.apk, FCM: double-sweat-<Version>-fcm.apk).
# Die FCM-APK baust du mit "pnpm android:apk:fcm" oder holst sie als Artefakt "apk-fcm" aus dem Lauf des Release-Workflows.
#
# Voraussetzung: der Server läuft mit docker compose (Container "double-sweat", Daten unter /data). Abweichend:
#   DS_CONTAINER=anderer-name   DS_APP_UPDATE_DIR=/pfad/im/container
# Alte Versionen löschen:  docker exec -u root double-sweat rm /data/app-update/double-sweat-0.2.0.apk
set -eu

CONTAINER="${DS_CONTAINER:-double-sweat}"
DIR="${DS_APP_UPDATE_DIR:-/data/app-update}"

if [ "$#" -eq 0 ]; then
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi

for file in "$@"; do
  if [ ! -f "$file" ]; then
    echo "Die Datei gibt es nicht: $file" >&2
    exit 1
  fi
  name="$(basename "$file")"
  if ! printf '%s' "$name" | grep -Eq '^double-sweat-[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?(-fcm)?\.apk$'; then
    echo "Ungültiger Dateiname: $name (erwartet: double-sweat-<Version>.apk oder double-sweat-<Version>-fcm.apk)" >&2
    exit 1
  fi
  docker cp "$file" "$CONTAINER:$DIR/$name"
  echo "Abgelegt: $name"
done
echo "Fertig. Die App findet die Dateien unter Profil → App-Update (der Server liest den Ordner bei jeder Anfrage)."
