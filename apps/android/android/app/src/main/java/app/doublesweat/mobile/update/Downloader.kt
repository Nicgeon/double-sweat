package app.doublesweat.mobile.update

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Lädt eine Datei und bildet dabei ihre SHA-256-Prüfsumme. Nur über HTTPS zu den erlaubten Hosts, auch bei jeder
 * Weiterleitung (GitHub leitet Release-Dateien auf einen anderen Host weiter); mit Größengrenze und Abbruch.
 * Kennt kein Android, damit es sich mit einem lokalen Server prüfen lässt.
 */
class Downloader(
    private val allow: (String) -> Boolean = UpdatePolicy::isAllowedUrl,
    private val maxRedirects: Int = 5,
    /** Zusätzliche Kopfzeilen jeder Anfrage (etwa das Zugangstoken beim Server). Mit Token gehören keine Weiterleitungen dazu. */
    private val headers: Map<String, String> = emptyMap(),
) {
    /** `code` ist für die Oberfläche gedacht (die erklärt es in der Sprache der Person). */
    class Failure(val code: String, message: String) : Exception(message)

    data class Result(val bytes: Long, val sha256: String)

    private fun open(start: String): HttpURLConnection {
        var current = start
        for (hop in 0..maxRedirects) {
            if (!allow(current)) throw Failure("url_not_allowed", "Adresse nicht erlaubt: $current")
            val conn = URL(current).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000
            conn.setRequestProperty("Accept", "application/octet-stream")
            headers.forEach { (name, value) -> conn.setRequestProperty(name, value) }
            val status = conn.responseCode
            when (status) {
                HttpURLConnection.HTTP_OK -> return conn
                301, 302, 303, 307, 308 -> {
                    val location = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (location.isNullOrBlank()) throw Failure("http", "Weiterleitung ohne Ziel")
                    current = URL(URL(current), location).toString()
                }
                else -> {
                    conn.disconnect()
                    throw Failure("http", "Der Server antwortet mit $status")
                }
            }
        }
        throw Failure("http", "Zu viele Weiterleitungen")
    }

    /** Lädt `url` nach `target` (erst als `.part`, dann umbenannt). Bei jedem Fehler bleibt keine Teildatei zurück. */
    fun download(
        url: String,
        target: File,
        maxBytes: Long,
        isCancelled: () -> Boolean = { false },
        onProgress: (bytes: Long, total: Long) -> Unit = { _, _ -> },
    ): Result {
        target.parentFile?.mkdirs()
        val part = File(target.parentFile, target.name + ".part")
        try {
            val conn = try {
                open(url)
            } catch (e: Failure) {
                throw e
            } catch (e: IOException) {
                throw Failure("network", e.message ?: "Netzwerkfehler")
            }
            try {
                val total = conn.contentLengthLong
                if (total > maxBytes) throw Failure("too_large", "Die Datei ist zu groß")
                val digest = MessageDigest.getInstance("SHA-256")
                var bytes = 0L
                var lastReport = 0L
                conn.inputStream.use { input ->
                    part.outputStream().use { output ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            if (isCancelled()) throw Failure("cancelled", "Abgebrochen")
                            val n = input.read(buffer)
                            if (n < 0) break
                            bytes += n
                            if (bytes > maxBytes) throw Failure("too_large", "Die Datei ist zu groß")
                            digest.update(buffer, 0, n)
                            output.write(buffer, 0, n)
                            // Nicht bei jedem Häppchen melden: die Oberfläche braucht höchstens ein paar Mal pro Sekunde
                            if (bytes - lastReport >= 64 * 1024) {
                                lastReport = bytes
                                onProgress(bytes, total)
                            }
                        }
                    }
                }
                if (total >= 0 && bytes != total) throw Failure("network", "Die Datei ist unvollständig angekommen")
                onProgress(bytes, if (total >= 0) total else bytes)
                if (target.exists()) target.delete()
                if (!part.renameTo(target)) throw Failure("storage", "Die Datei lässt sich nicht speichern")
                return Result(bytes, digest.digest().joinToString("") { "%02x".format(it) })
            } catch (e: IOException) {
                throw Failure("network", e.message ?: "Netzwerkfehler")
            } finally {
                conn.disconnect()
            }
        } catch (e: Throwable) {
            part.delete()
            throw e
        }
    }

    /** Kleine Textdatei (die Prüfsummen) laden. */
    fun text(url: String, maxBytes: Long = UpdatePolicy.MAX_TEXT_BYTES): String {
        val conn = try {
            open(url)
        } catch (e: Failure) {
            throw e
        } catch (e: IOException) {
            throw Failure("network", e.message ?: "Netzwerkfehler")
        }
        try {
            val out = java.io.ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buffer = ByteArray(4096)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    out.write(buffer, 0, n)
                    if (out.size() > maxBytes) throw Failure("too_large", "Die Datei ist zu groß")
                }
            }
            return out.toString(Charsets.UTF_8.name())
        } catch (e: IOException) {
            throw Failure("network", e.message ?: "Netzwerkfehler")
        } finally {
            conn.disconnect()
        }
    }
}
