package app.doublesweat.mobile.update

import java.io.File
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Der Download gegen einen echten kleinen Server auf diesem Rechner (nur hier ist http erlaubt). */
class DownloaderTest {
    @get:Rule val folder = TemporaryFolder()

    private lateinit var server: ServerSocket
    private val body = ByteArray(300_000) { (it * 7).toByte() }
    private val sha = MessageDigest.getInstance("SHA-256").digest(body).joinToString("") { "%02x".format(it) }
    private var base = ""

    /** Eine Antwort des kleinen Test-Servers. */
    private class Reply(val status: Int, val data: ByteArray = ByteArray(0), val headers: Map<String, String> = emptyMap())

    /** Die Kopfzeile "Authorization" der letzten Anfrage (null, wenn keine kam). */
    @Volatile private var lastAuthorization: String? = null

    private val routes = mutableMapOf<String, Reply>()

    private fun serve(client: Socket) {
        client.use {
            val reader = it.getInputStream().bufferedReader(Charsets.ISO_8859_1)
            val path = reader.readLine()?.split(" ")?.getOrNull(1) ?: return
            // Anfragekopf bis zur Leerzeile lesen
            lastAuthorization = null
            while (true) {
                val line = reader.readLine()
                if (line.isNullOrEmpty()) break
                if (line.startsWith("Authorization:", ignoreCase = true)) lastAuthorization = line.substringAfter(':').trim()
            }
            val reply =
                if (path == "/secret") {
                    if (lastAuthorization == "Bearer geheim") Reply(200, body) else Reply(401, "no".toByteArray())
                } else {
                    routes[path] ?: Reply(404)
                }
            val out = it.getOutputStream()
            val head = StringBuilder("HTTP/1.1 ${reply.status} X\r\nContent-Length: ${reply.data.size}\r\nConnection: close\r\n")
            reply.headers.forEach { (k, v) -> head.append("$k: $v\r\n") }
            head.append("\r\n")
            out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
            try {
                out.write(reply.data)
                out.flush()
            } catch (e: java.io.IOException) {
                // Der Empfänger hat abgebrochen (Test "Abbruch", "Größengrenze")
            }
        }
    }

    @Before
    fun start() {
        server = ServerSocket(0, 10, java.net.InetAddress.getByName("127.0.0.1"))
        base = "http://127.0.0.1:${server.localPort}"
        routes["/ok"] = Reply(200, body)
        routes["/redirect"] = Reply(302, headers = mapOf("Location" to "/ok"))
        routes["/evil"] = Reply(302, headers = mapOf("Location" to "https://evil.example/x.apk"))
        routes["/loop"] = Reply(302, headers = mapOf("Location" to "/loop"))
        routes["/missing"] = Reply(404, "nope".toByteArray())
        routes["/sums"] = Reply(200, "$sha  double-sweat-0.3.0.apk\n".toByteArray())
        routes["/huge"] = Reply(200, ByteArray(2_000_000))
        thread(isDaemon = true) {
            while (!server.isClosed) {
                try {
                    val client = server.accept()
                    thread(isDaemon = true) { serve(client) }
                } catch (e: java.io.IOException) {
                    return@thread
                }
            }
        }
    }

    @After
    fun stop() = server.close()

    // Nur der lokale Test-Server ist erlaubt; die echte Regel (nur GitHub) prüft UpdatePolicyTest
    private fun downloader() = Downloader(allow = { it.startsWith(base) }, maxRedirects = 3)

    private fun target() = File(folder.root, "updates/double-sweat-0.3.0.apk")

    @Test
    fun loadsTheFileAndComputesTheChecksum() {
        val progress = mutableListOf<Pair<Long, Long>>()
        val result = downloader().download("$base/ok", target(), 10_000_000, onProgress = { b, t -> progress += b to t })
        assertEquals(body.size.toLong(), result.bytes)
        assertEquals(sha, result.sha256)
        assertTrue(target().readBytes().contentEquals(body))
        assertFalse(File(target().path + ".part").exists())
        // Fortschritt wird gemeldet und endet bei "alles"
        assertTrue(progress.size >= 2)
        assertEquals(body.size.toLong() to body.size.toLong(), progress.last())
        assertTrue(progress.map { it.first }.zipWithNext().all { (a, b) -> a <= b })
    }

    @Test
    fun followsARedirectOnTheAllowedHost() {
        assertEquals(sha, downloader().download("$base/redirect", target(), 10_000_000).sha256)
    }

    @Test
    fun refusesARedirectToAForeignHostBeforeConnectingThere() {
        try {
            downloader().download("$base/evil", target(), 10_000_000)
            fail("sollte abgelehnt werden")
        } catch (e: Downloader.Failure) {
            assertEquals("url_not_allowed", e.code)
        }
        assertFalse(target().exists())
    }

    @Test
    fun refusesAnAddressThatIsNotAllowedFromTheStart() {
        try {
            Downloader().download("http://127.0.0.1:1/x.apk", target(), 10_000_000)
            fail("sollte abgelehnt werden")
        } catch (e: Downloader.Failure) {
            assertEquals("url_not_allowed", e.code)
        }
    }

    @Test
    fun givesUpOnEndlessRedirects() {
        try {
            downloader().download("$base/loop", target(), 10_000_000)
            fail("sollte scheitern")
        } catch (e: Downloader.Failure) {
            assertEquals("http", e.code)
        }
    }

    @Test
    fun reportsAnErrorStatusWithoutLeavingAFile() {
        try {
            downloader().download("$base/missing", target(), 10_000_000)
            fail("sollte scheitern")
        } catch (e: Downloader.Failure) {
            assertEquals("http", e.code)
        }
        assertFalse(target().exists())
        assertFalse(File(target().path + ".part").exists())
    }

    @Test
    fun stopsAtTheSizeLimit() {
        try {
            downloader().download("$base/huge", target(), 1_000_000)
            fail("sollte scheitern")
        } catch (e: Downloader.Failure) {
            assertEquals("too_large", e.code)
        }
        assertFalse(target().exists())
        assertFalse(File(target().path + ".part").exists())
    }

    @Test
    fun canBeCancelledAndLeavesNothingBehind() {
        var reads = 0
        try {
            downloader().download("$base/ok", target(), 10_000_000, isCancelled = { ++reads > 2 })
            fail("sollte abbrechen")
        } catch (e: Downloader.Failure) {
            assertEquals("cancelled", e.code)
        }
        assertFalse(target().exists())
        assertFalse(File(target().path + ".part").exists())
    }

    @Test
    fun replacesAnOlderFileOfTheSameName() {
        target().parentFile?.mkdirs()
        target().writeText("alt")
        downloader().download("$base/ok", target(), 10_000_000)
        assertTrue(target().readBytes().contentEquals(body))
    }

    @Test
    fun readsTheChecksumFile() {
        val text = downloader().text("$base/sums")
        assertEquals(sha, UpdatePolicy.parseChecksums(text)["double-sweat-0.3.0.apk"])
    }

    @Test
    fun checksumFileHasASizeLimitToo() {
        try {
            downloader().text("$base/huge", maxBytes = 1024)
            fail("sollte scheitern")
        } catch (e: Downloader.Failure) {
            assertEquals("too_large", e.code)
        }
    }

    @Test
    fun sendsTheHeaderToTheServerAndNeverFollowsARedirectWithIt() {
        val auth = Downloader(allow = { it.startsWith(base) }, maxRedirects = 0, headers = mapOf("Authorization" to "Bearer geheim"))
        val result = auth.download("$base/secret", target(), 10_000_000)
        assertEquals(sha, result.sha256)
        assertEquals("Bearer geheim", lastAuthorization)
        // Ohne das Token lehnt der Server ab
        try {
            downloader().download("$base/secret", File(folder.root, "x.apk"), 10_000_000)
            fail("sollte abgelehnt werden")
        } catch (e: Downloader.Failure) {
            assertEquals("http", e.code)
        }
        // Eine Weiterleitung wird mit Token nie verfolgt: das Token ginge sonst an einen anderen Host
        try {
            auth.download("$base/redirect", File(folder.root, "y.apk"), 10_000_000)
            fail("sollte scheitern")
        } catch (e: Downloader.Failure) {
            assertEquals("http", e.code)
        }
    }
}
