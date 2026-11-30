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
# Nach der letzten Datei sagt der Server den Nutzern der App per Mitteilung Bescheid (einmal je Version; Vorabversionen nur
# denen, die sie in "Benachrichtigungen" eingeschaltet haben). Ohne Mitteilung: DS_UPDATE_ANNOUNCE=0.
# Alte Versionen löscht der Server beim Hochladen selbst (APP_UPDATE_KEEP, Standard 3 je Variante); von Hand:
#   docker exec -u root double-sweat rm /data/app-update/double-sweat-0.2.0.apk
set -eu

CONTAINER="${DS_CONTAINER:-double-sweat}"
DIR="${DS_APP_UPDATE_DIR:-/data/app-update}"
RETRIES="${DS_UPDATE_RETRIES:-3}"
WAIT="${DS_UPDATE_RETRY_WAIT:-10}"

if [ "$#" -eq 0 ]; then
  sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//' >&2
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
  announce="$3"
  sha="$(sha256sum "$file" | cut -d' ' -f1)"
  answer="$(mktemp)"
  try=1
  while :; do
    # curl meldet nur den Statuscode: So lässt sich ein Fehler der Einrichtung von einem Netzproblem unterscheiden
    code="$(curl -sS --max-time 600 -o "$answer" -w '%{http_code}' -X PUT "$URL/api/v1/app/updates/$name" \
      -H "Authorization: Bearer $DS_UPDATE_TOKEN" \
      -H "X-Checksum-Sha256: $sha" \
      -H "X-Update-Announce: $announce" \
      -H "Content-Type: application/vnd.android.package-archive" \
      --data-binary "@$file" 2>/dev/null || true)"
    case "$code" in
      201)
        # Der Server nennt, wie vielen Personen er Bescheid gegeben hat (nur nach der letzten Datei)
        people="$(sed -n 's/.*"announced": *\([0-9][0-9]*\).*/\1/p' "$answer")"
        [ "${people:-0}" -gt 0 ] && echo "Mitteilung über die neue Version an $people Person(en) geschickt."
        rm -f "$answer"
        return 0
        ;;
      401)
        echo "Der Server lehnt das Token ab (401): DS_UPDATE_TOKEN weicht von APP_UPDATE_TOKEN in der .env des Servers ab." >&2
        rm -f "$answer"
        return 1
        ;;
      404)
        echo "Der Server kennt das Hochladen nicht oder hat es ausgeschaltet (404). Läuft er mit einem Image ab 0.3.0-rc.3 (docker compose pull; bei DS_IMAGE=…:latest gibt es nur stabile Versionen, nimm :beta) und steht APP_UPDATE_TOKEN in seiner .env (danach docker compose up -d)?" >&2
        rm -f "$answer"
        return 1
        ;;
      400 | 413)
        echo "Der Server nimmt $name nicht an ($code): $(head -c 300 "$answer")" >&2
        [ "$code" = 413 ] && echo "Ein Reverse-Proxy vor dem Server erlaubt vielleicht zu kleine Uploads (die APK ist rund 6 MB groß)." >&2
        rm -f "$answer"
        return 1
        ;;
    esac
    # Alles andere (kein Antwortcode, 5xx, 429): vermutlich vorübergehend, neu versuchen
    if [ "$try" -ge "$RETRIES" ]; then
      echo "Hochladen von $name ist nach $try Versuchen gescheitert (Antwort: ${code:-keine}; Server erreichbar?)." >&2
      rm -f "$answer"
      return 1
    fi
    echo "Versuch $try von $RETRIES für $name fehlgeschlagen (Antwort: ${code:-keine}), neuer Versuch in ${WAIT} Sekunden." >&2
    try=$((try + 1))
    sleep "$WAIT"
  done
}

position=0
for file in "$@"; do
  position=$((position + 1))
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
    # Nur die letzte Datei löst die Mitteilung aus: Bis dahin ist alles oben (Standard- und FCM-Variante)
    announce=0
    [ "$position" -eq "$#" ] && [ "${DS_UPDATE_ANNOUNCE:-1}" != 0 ] && announce=1
    upload "$file" "$name" "$announce"
  else
    docker cp "$file" "$CONTAINER:$DIR/$name"
  fi
  echo "Abgelegt: $name"
done
echo "Fertig. Die App findet die Dateien unter Profil → App-Update (der Server liest den Ordner bei jeder Anfrage)."
