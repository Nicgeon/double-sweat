package app.doublesweat.mobile.update

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import java.io.File
import java.security.MessageDigest

/** Liest Paketname, Versionscode und Signaturzertifikate: von der installierten App und von einer heruntergeladenen APK-Datei. */
object ApkInspector {
    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    private fun fingerprints(signatures: Array<Signature>?): Set<String> =
        signatures
            ?.map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }
            ?.toSet()
            ?: emptySet()

    @Suppress("DEPRECATION")
    private fun identity(info: PackageInfo?): ApkIdentity? {
        info ?: return null
        val signatures =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else info.signatures
        val code =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
        return ApkIdentity(info.packageName, code, fingerprints(signatures))
    }

    @Suppress("DEPRECATION")
    private val flags =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }

    /** Diese App, wie sie installiert ist. */
    @Suppress("DEPRECATION")
    fun installed(context: Context): ApkIdentity? =
        try {
            identity(context.packageManager.getPackageInfo(context.packageName, flags))
        } catch (e: Exception) {
            null
        }

    /** Die APK-Datei; null, wenn Android sie nicht als Paket lesen kann. */
    @Suppress("DEPRECATION")
    fun archive(context: Context, file: File): ApkIdentity? =
        try {
            identity(context.packageManager.getPackageArchiveInfo(file.absolutePath, flags))
        } catch (e: Exception) {
            null
        }
}
