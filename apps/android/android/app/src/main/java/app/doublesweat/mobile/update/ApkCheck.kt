package app.doublesweat.mobile.update

/** Wer ein APK ist: Paketname, Versionscode und die Fingerabdrücke (SHA-256, hex) seiner Signaturzertifikate. */
data class ApkIdentity(val packageName: String, val versionCode: Long, val signers: Set<String>)

enum class Verdict(val code: String) {
    OK("ok"),

    /** Kein lesbares APK oder ohne Signatur */
    INVALID("invalid_apk"),

    /** Ein anderes Paket würde als zweite App daneben installiert, nicht als Update */
    WRONG_PACKAGE("wrong_package"),

    /** Mit einem anderen Schlüssel signiert: Android würde das Update ohnehin ablehnen */
    WRONG_SIGNER("wrong_signer"),

    /** Eine ältere Version als die installierte */
    DOWNGRADE("downgrade"),
}

object ApkCheck {
    /**
     * Ist das heruntergeladene APK ein Update dieser App? Android prüft beim Installieren ebenfalls, aber erst dann, und
     * mit einer allgemeinen Meldung; so sagt die App vorher genau, woran es liegt, und startet nichts Falsches.
     * Dieselbe Versionsnummer ist erlaubt (Vorabversion und stabiles Release haben denselben Versionscode).
     */
    fun verdict(installed: ApkIdentity, archive: ApkIdentity?): Verdict {
        if (archive == null || archive.signers.isEmpty()) return Verdict.INVALID
        if (archive.packageName != installed.packageName) return Verdict.WRONG_PACKAGE
        if (archive.signers != installed.signers) return Verdict.WRONG_SIGNER
        if (archive.versionCode < installed.versionCode) return Verdict.DOWNGRADE
        return Verdict.OK
    }
}
