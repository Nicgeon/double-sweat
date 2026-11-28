package app.doublesweat.mobile.update

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import app.doublesweat.mobile.BuildConfig
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Brücke zum Web für das Update der App: lädt die APK eines GitHub-Releases, prüft Prüfsumme, Paket und Signatur und
 * übergibt sie dem Installer von Android. Was es als neue Version gibt, fragt die Oberfläche selbst bei GitHub ab.
 *
 * Sicherheit in Schichten: Es wird nur von GitHub geladen (jede Weiterleitung geprüft), die SHA-256-Prüfsumme muss zur
 * Angabe des Releases passen, und die Datei muss dasselbe Paket mit demselben Signaturschlüssel sein wie die
 * installierte App. Android prüft beim Installieren noch einmal und verlangt die Bestätigung der Person.
 */
@CapacitorPlugin(name = "AppUpdate")
class AppUpdatePlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var job: Job? = null

    @Volatile private var cancelled = false

    /** Die geprüfte, installierbare Datei dieser Sitzung. */
    private var ready: File? = null

    override fun load() {
        // Reste einer früheren Sitzung (längst installiert oder verworfen)
        updatesDir().deleteRecursively()
    }

    override fun handleOnDestroy() {
        cancelled = true
        scope.cancel()
    }

    private fun updatesDir() = File(context.cacheDir, "updates")

    /** Das Update gibt es nicht im Debug-Build: er hat ein anderes Paket (".debug") als das Release. */
    private val supported get() = !BuildConfig.DEBUG

    @PluginMethod
    fun info(call: PluginCall) {
        call.resolve(
            JSObject().apply {
                put("supported", supported)
                put("version", BuildConfig.VERSION_NAME)
                put("flavor", BuildConfig.FLAVOR)
                put("canInstall", context.packageManager.canRequestPackageInstalls())
            },
        )
    }

    /**
     * Lädt `url` (die Release-Datei `name`) und prüft sie. `sha256` kommt aus den Angaben des Releases; fehlt es, wird die
     * Prüfsummen-Datei `sumsUrl` des Releases gelesen. Ohne Prüfsumme wird nichts angenommen.
     */
    @PluginMethod
    fun download(call: PluginCall) {
        val url = call.getString("url").orEmpty()
        val name = call.getString("name").orEmpty()
        val sumsUrl = call.getString("sumsUrl")
        val given = UpdatePolicy.normalizeSha(call.getString("sha256"))
        // Mit Zugangstoken kommt die Datei vom eigenen Server der Person: nur HTTPS, keine Weiterleitung, Prüfsumme Pflicht
        val bearer = call.getString("bearer")?.takeIf { it.isNotBlank() }
        if (!supported) return call.reject("Im Test-Build gibt es kein Update", "unsupported")
        if (bearer == null && !UpdatePolicy.isAllowedUrl(url)) return call.reject("Adresse nicht erlaubt", "url_not_allowed")
        if (bearer != null && !UpdatePolicy.isHttpsUrl(url)) return call.reject("Adresse nicht erlaubt", "url_not_allowed")
        if (bearer != null && given == null) return call.reject("Keine Prüfsumme zum Update", "no_checksum")
        if (!UpdatePolicy.isAllowedFileName(name)) return call.reject("Dateiname nicht erlaubt", "invalid_name")
        // Eine FCM-App darf keine Standard-APK installieren (und umgekehrt): anderes Paket, nicht ein Update
        if (UpdatePolicy.flavorOf(name) != BuildConfig.FLAVOR) return call.reject("Falsche Variante", "wrong_flavor")
        if (job?.isActive == true) return call.reject("Es läuft schon ein Download", "busy")

        cancelled = false
        ready = null
        job =
            scope.launch {
                try {
                    val result =
                        withContext(Dispatchers.IO) {
                            val downloader =
                                if (bearer != null) {
                                    Downloader(
                                        allow = UpdatePolicy::isHttpsUrl,
                                        maxRedirects = 0,
                                        headers = mapOf("Authorization" to "Bearer $bearer"),
                                    )
                                } else {
                                    Downloader()
                                }
                            val expected = given ?: sumsUrl?.let {
                                if (!UpdatePolicy.isAllowedUrl(it)) {
                                    throw Downloader.Failure("url_not_allowed", "Adresse nicht erlaubt")
                                }
                                UpdatePolicy.normalizeSha(UpdatePolicy.parseChecksums(downloader.text(it))[name])
                            } ?: throw Downloader.Failure("no_checksum", "Keine Prüfsumme zum Update")
                            val file = File(updatesDir(), name)
                            val saved =
                                downloader.download(
                                    url,
                                    file,
                                    UpdatePolicy.MAX_APK_BYTES,
                                    isCancelled = { cancelled },
                                    onProgress = { bytes, total ->
                                        notifyListeners(
                                            "progress",
                                            JSObject().put("bytes", bytes).put("total", total),
                                        )
                                    },
                                )
                            if (saved.sha256 != expected) {
                                file.delete()
                                throw Downloader.Failure("checksum", "Die Prüfsumme stimmt nicht")
                            }
                            val installed = ApkInspector.installed(context)
                                ?: throw Downloader.Failure("invalid_apk", "Die installierte App ist nicht lesbar")
                            val verdict = ApkCheck.verdict(installed, ApkInspector.archive(context, file))
                            if (verdict != Verdict.OK) {
                                file.delete()
                                throw Downloader.Failure(verdict.code, "Das Update passt nicht zur App: ${verdict.code}")
                            }
                            ready = file
                            saved
                        }
                    call.resolve(JSObject().put("bytes", result.bytes).put("sha256", result.sha256))
                } catch (e: Downloader.Failure) {
                    call.reject(e.message, e.code)
                } catch (e: Exception) {
                    call.reject(e.message ?: "Fehler beim Laden", "network")
                }
            }
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        cancelled = true
        call.resolve()
    }

    /** Übergibt die geprüfte Datei dem Installer; fehlt die Erlaubnis "Unbekannte Apps installieren", meldet es das. */
    @PluginMethod
    fun install(call: PluginCall) {
        val file = ready
        if (file == null || !file.exists()) return call.reject("Es ist kein geprüftes Update geladen", "not_ready")
        if (!context.packageManager.canRequestPackageInstalls()) {
            return call.resolve(JSObject().put("started", false).put("needsPermission", true))
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent =
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
            call.resolve(JSObject().put("started", true).put("needsPermission", false))
        } catch (e: ActivityNotFoundException) {
            call.reject("Auf dem Gerät gibt es keinen Installer", "no_installer")
        }
    }

    /** Öffnet die Android-Einstellung "Unbekannte Apps installieren" für diese App. */
    @PluginMethod
    fun openInstallSettings(call: PluginCall) {
        val intent =
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
            call.resolve()
        } catch (e: ActivityNotFoundException) {
            call.reject("Die Einstellung lässt sich nicht öffnen", "no_settings")
        }
    }
}
