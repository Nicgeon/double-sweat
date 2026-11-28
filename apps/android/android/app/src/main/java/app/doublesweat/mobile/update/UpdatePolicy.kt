package app.doublesweat.mobile.update

import java.net.URI

/**
 * Regeln für das In-App-Update, ohne Android-Klassen (damit sie sich als einfache Tests prüfen lassen): Von wo darf
 * geladen werden, wie darf die Datei heißen, wie liest man eine Prüfsummen-Datei.
 */
object UpdatePolicy {
    /** So groß darf ein Update höchstens sein (die App ist rund 5 MB; alles weit darüber ist kein Update von uns). */
    const val MAX_APK_BYTES = 150L * 1024 * 1024

    /** Die Prüfsummen-Datei ist winzig. */
    const val MAX_TEXT_BYTES = 64L * 1024

    /** GitHub liefert Release-Dateien über github.com aus und leitet auf diese Hosts weiter. */
    private val HOSTS = setOf("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")

    /**
     * Nur HTTPS auf dem Standardport, ohne Zugangsdaten in der Adresse, und nur zu GitHub (github.com und dessen
     * githubusercontent.com). Das gilt für die Adresse und für jede Weiterleitung auf dem Weg.
     */
    fun isAllowedUrl(raw: String): Boolean {
        val uri = try {
            URI(raw)
        } catch (e: Exception) {
            return false
        }
        if (uri.scheme != "https" || uri.userInfo != null) return false
        if (uri.port != -1 && uri.port != 443) return false
        val host = uri.host?.lowercase() ?: return false
        return host in HOSTS || host.endsWith(".githubusercontent.com")
    }

    /**
     * Für einen Download vom eigenen Server (mit Zugangstoken): irgendein HTTPS-Host, ohne Zugangsdaten in der Adresse.
     * Der Server ist der, bei dem die Person angemeldet ist; Weiterleitungen gibt es dabei nie (das Token geht nur dorthin).
     */
    fun isHttpsUrl(raw: String): Boolean {
        val uri = try {
            URI(raw)
        } catch (e: Exception) {
            return false
        }
        return uri.scheme == "https" && uri.userInfo == null && !uri.host.isNullOrBlank()
    }

    private val FILE_NAME = Regex("^double-sweat-[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.]+)?(-fcm)?\\.apk$")

    /** Der Name der Release-Datei, wie ihn der Workflow vergibt; so kann er nie aus dem Ordner der Updates ausbrechen. */
    fun isAllowedFileName(name: String): Boolean = FILE_NAME.matches(name)

    /** Zu welcher Variante gehört die Datei? `fcm`, wenn der Name auf `-fcm.apk` endet, sonst `foss`. */
    fun flavorOf(name: String): String = if (name.endsWith("-fcm.apk")) "fcm" else "foss"

    private val SHA = Regex("^[0-9a-f]{64}$")

    /** Eine SHA-256-Angabe in Kleinbuchstaben, auch aus der Schreibweise "sha256:…" von GitHub; sonst null. */
    fun normalizeSha(value: String?): String? {
        val v = value?.trim()?.lowercase()?.removePrefix("sha256:") ?: return null
        return if (SHA.matches(v)) v else null
    }

    /** Liest eine Datei im Format von `sha256sum` ("<hash>  <name>", bei Binärdateien "<hash> *<name>"). */
    fun parseChecksums(text: String): Map<String, String> {
        val result = linkedMapOf<String, String>()
        for (line in text.lineSequence()) {
            val match = Regex("^([0-9A-Fa-f]{64}) [ *](.+)$").matchEntire(line.trim()) ?: continue
            result[match.groupValues[2].trim()] = match.groupValues[1].lowercase()
        }
        return result
    }
}
