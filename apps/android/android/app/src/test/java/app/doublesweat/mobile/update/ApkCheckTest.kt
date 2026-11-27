package app.doublesweat.mobile.update

import org.junit.Assert.assertEquals
import org.junit.Test

class ApkCheckTest {
    private val mine = ApkIdentity("app.doublesweat.mobile", 300, setOf("aa"))

    private fun archive(
        pkg: String = "app.doublesweat.mobile",
        code: Long = 300,
        signers: Set<String> = setOf("aa"),
    ) = ApkIdentity(pkg, code, signers)

    @Test
    fun aNewerOrEqualVersionOfTheSameAppWithTheSameKeyIsAnUpdate() {
        assertEquals(Verdict.OK, ApkCheck.verdict(mine, archive(code = 301)))
        // Vorabversion und stabiles Release haben denselben Versionscode
        assertEquals(Verdict.OK, ApkCheck.verdict(mine, archive(code = 300)))
    }

    @Test
    fun anOlderVersionIsADowngrade() {
        assertEquals(Verdict.DOWNGRADE, ApkCheck.verdict(mine, archive(code = 299)))
    }

    @Test
    fun anotherPackageWouldBeASecondApp() {
        assertEquals(Verdict.WRONG_PACKAGE, ApkCheck.verdict(mine, archive(pkg = "doublesweat.nicgeon.de")))
    }

    @Test
    fun anotherKeyIsRefused() {
        assertEquals(Verdict.WRONG_SIGNER, ApkCheck.verdict(mine, archive(signers = setOf("bb"))))
        assertEquals(Verdict.WRONG_SIGNER, ApkCheck.verdict(mine, archive(signers = setOf("aa", "bb"))))
    }

    @Test
    fun anUnreadableOrUnsignedFileIsInvalid() {
        assertEquals(Verdict.INVALID, ApkCheck.verdict(mine, null))
        assertEquals(Verdict.INVALID, ApkCheck.verdict(mine, archive(signers = emptySet())))
    }

    @Test
    fun theCodesAreTheOnesTheWebKnows() {
        assertEquals(
            listOf("ok", "invalid_apk", "wrong_package", "wrong_signer", "downgrade"),
            Verdict.values().map { it.code },
        )
    }
}
