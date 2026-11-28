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
# Zwei Wege, je nach Umgebungsvariablen:
#   1. Hochladen (ohne Zugang zum Server): DS_UPDATE_URL=https://sweat.example.org DS_UPDATE_TOKEN=<Token>
#      Der Server nimmt die Datei mit dem Token an (APP_UPDATE_TOKEN in seiner .env). Das macht auch der Release-Workflow
#      von selbst, wenn die Secrets DS_UPDATE_TOKEN (und DS_UPDATE_URL oder DS_SERVER_URL) gesetzt sind.
#   2. Kopieren auf dem Server-Rechner: docker cp in den Container (Standard "double-sweat", Daten unter /data).
#      Abweichend: DS_CONTAINER=anderer-name   DS_APP_UPDATE_DIR=/pfad/im/container
# Alte Versionen löscht der Server beim Hochladen selbst (APP_UPDATE_KEEP, Standard 3 je Variante); von Hand:
#   docker exec -u root double-sweat rm /data/app-update/double-sweat-0.2.0.apk
set -eu

CONTAINER="${DS_CONTAINER:-double-sweat}"
DIR="${DS_APP_UPDATE_DIR:-/data/app-update}"
RETRIES="${DS_UPDATE_RETRIES:-3}"
WAIT="${DS_UPDATE_RETRY_WAIT:-10}"

if [ "$#" -eq 0 ]; then
  sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi

MODE=docker
if [ -n "${DS_UPDATE_URL:-}" ] && [ -n "${DS_UPDATE_TOKEN:-}" ]; then
  MODE=http
  URL="${DS_UPDATE_URL%/}"
  case "$URL" in *://*) ;; *) URL="https://$URL" ;; esac # ohne Schema gilt https, wie bei DS_SERVER_URL
  # Das Token geht im Klartext in die Kopfzeile: nur über HTTPS (zum Ausprobieren auch auf diesem Rechner)
  case "$URL" in
    https://* | http://127.0.0.1* | http://localhost*) ;;
    *)
      echo "DS_UPDATE_URL muss mit https:// beginnen (war: $URL)." >&2
      exit 2
      ;;
  esac
fi

upload() {
  file="$1"
  name="$2"
  sha="$(sha256sum "$file" | cut -d' ' -f1)"
  try=1
  while :; do
    if answer="$(curl --fail-with-body -sS --max-time 600 -X PUT "$URL/api/v1/app/updates/$name" \
      -H "Authorization: Bearer $DS_UPDATE_TOKEN" \
      -H "X-Checksum-Sha256: $sha" \
      -H "Content-Type: application/vnd.android.package-archive" \
      --data-binary "@$file" 2>&1)"; then
      return 0
    fi
    # Was der Server geantwortet hat (etwa "Die Datei ist keine APK"), hilft bei der Suche nach dem Fehler
    echo "$answer" | head -c 300 >&2
    echo >&2
    if [ "$try" -ge "$RETRIES" ]; then
      echo "Hochladen von $name ist nach $try Versuchen gescheitert (Server erreichbar? Token richtig? Hochladen eingeschaltet: APP_UPDATE_TOKEN?)." >&2
      return 1
    fi
    echo "Versuch $try von $RETRIES für $name fehlgeschlagen, neuer Versuch in ${WAIT} Sekunden." >&2
    try=$((try + 1))
    sleep "$WAIT"
  done
}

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
  if [ "$MODE" = http ]; then
    upload "$file" "$name"
  else
    docker cp "$file" "$CONTAINER:$DIR/$name"
  fi
  echo "Abgelegt: $name"
done
echo "Fertig. Die App findet die Dateien unter Profil → App-Update (der Server liest den Ordner bei jeder Anfrage)."
