package app.doublesweat.mobile.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatePolicyTest {
    @Test
    fun onlyHttpsToGithubIsAllowed() {
        val ok =
            listOf(
                "https://github.com/Nicgeon/double-sweat/releases/download/v0.3.0/double-sweat-0.3.0.apk",
                "https://objects.githubusercontent.com/github-production-release-asset/abc",
                "https://release-assets.githubusercontent.com/github-production-release-asset/abc",
                "https://some.new.githubusercontent.com/x",
                "https://GitHub.com:443/x",
            )
        for (url in ok) assertTrue(url, UpdatePolicy.isAllowedUrl(url))
    }

    @Test
    fun everythingElseIsRefused() {
        val bad =
            listOf(
                "http://github.com/x", // kein Klartext
                "https://github.com.evil.example/x", // Tarn-Adresse
                "https://evilgithubusercontent.com/x", // kein Punkt vor dem Namen
                "https://github.com@evil.example/x", // Zugangsdaten vor dem eigentlichen Host
                "https://user:pw@github.com/x",
                "https://github.com:8443/x",
                "https://api.github.com/x", // das Web fragt die Releases ab, geladen wird nur von den Release-Hosts
                "ftp://github.com/x",
                "file:///data/x",
                "javascript:alert(1)",
                "github.com/x",
                "",
                "https://",
                "https://githubusercontent.com/x", // ohne Unterdomain
            )
        for (url in bad) assertFalse(url, UpdatePolicy.isAllowedUrl(url))
    }

    @Test
    fun yourOwnServerNeedsOnlyHttpsWithoutCredentials() {
        for (url in listOf("https://sweat.example.org/api/v1/app/updates/double-sweat-0.3.0-fcm.apk", "https://192.0.2.7:8443/x")) {
            assertTrue(url, UpdatePolicy.isHttpsUrl(url))
        }
        for (url in listOf("http://sweat.example.org/x", "https://user:pw@sweat.example.org/x", "ftp://sweat.example.org/x", "sweat.example.org/x", "https://", "", "file:///data/x")) {
            assertFalse(url, UpdatePolicy.isHttpsUrl(url))
        }
    }

    @Test
    fun fileNamesAreTheOnesOfTheWorkflowOnly() {
        for (name in listOf("double-sweat-0.3.0.apk", "double-sweat-0.3.0-rc.2.apk", "double-sweat-1.12.3-fcm.apk", "double-sweat-0.3.0-rc.2-fcm.apk")) {
            assertTrue(name, UpdatePolicy.isAllowedFileName(name))
        }
        for (name in listOf("", "../double-sweat-0.3.0.apk", "double-sweat-0.3.0.apk/../x", "x.apk", "double-sweat-0.3.apk", "double-sweat-0.3.0.zip", "double-sweat-0.3.0.apk ", "/double-sweat-0.3.0.apk", "double-sweat-0.3.0-fcm-x.apk")) {
            assertFalse("'$name'", UpdatePolicy.isAllowedFileName(name))
        }
    }

    @Test
    fun flavorFollowsTheFileName() {
        assertEquals("foss", UpdatePolicy.flavorOf("double-sweat-0.3.0.apk"))
        assertEquals("foss", UpdatePolicy.flavorOf("double-sweat-0.3.0-rc.1.apk"))
        assertEquals("fcm", UpdatePolicy.flavorOf("double-sweat-0.3.0-fcm.apk"))
        assertEquals("fcm", UpdatePolicy.flavorOf("double-sweat-0.3.0-rc.1-fcm.apk"))
    }

    @Test
    fun shaIsNormalized() {
        val hex = "A".repeat(32) + "b".repeat(32)
        assertEquals(hex.lowercase(), UpdatePolicy.normalizeSha(hex))
        assertEquals(hex.lowercase(), UpdatePolicy.normalizeSha("sha256:$hex"))
        assertEquals(hex.lowercase(), UpdatePolicy.normalizeSha("  SHA256:$hex \n"))
        assertNull(UpdatePolicy.normalizeSha(null))
        assertNull(UpdatePolicy.normalizeSha(""))
        assertNull(UpdatePolicy.normalizeSha("sha256:abc"))
        assertNull(UpdatePolicy.normalizeSha("g".repeat(64)))
        assertNull(UpdatePolicy.normalizeSha("a".repeat(65)))
    }

    @Test
    fun checksumFileIsParsedLikeSha256sumWritesIt() {
        val a = "0123456789abcdef".repeat(4)
        val b = "FEDCBA9876543210".repeat(4)
        val text = "$a  double-sweat-0.3.0.apk\n$b *double-sweat-0.3.0-fcm.apk\n\nkein hash  datei.apk\n"
        val sums = UpdatePolicy.parseChecksums(text)
        assertEquals(a, sums["double-sweat-0.3.0.apk"])
        assertEquals(b.lowercase(), sums["double-sweat-0.3.0-fcm.apk"])
        assertEquals(2, sums.size)
        assertTrue(UpdatePolicy.parseChecksums("").isEmpty())
    }
}
