package com.nexus.brawl

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

data class NexusRemoteRelease(
    val available: Boolean,
    val version: String,
    val versionCode: Int,
    val filename: String,
    val sizeBytes: Long,
    val downloadUrl: String
)

class BrawlUpdateChecker(private val activity: AppCompatActivity) {

    companion object {
        private const val GITHUB_RELEASES_API =
            "https://api.github.com/repos/N1SHPAXA/NEXUS/releases?per_page=10"
        private const val CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000L
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile
    private var activeDownloadId: Long = -1L
    private var pendingApkFile: File? = null
    private var pendingVersion: String = ""
    private var receiverRegistered = false
    private var lastCheckMs: Long = 0L

    private val downloadReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
            val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
            if (id != activeDownloadId || id <= 0L) return
            activeDownloadId = -1L
            val apk = pendingApkFile
            if (apk != null && apk.exists() && apk.length() > 1024L && isDownloadSuccessful(id)) {
                promptInstallApk(apk)
            }
        }
    }

    private fun isDownloadSuccessful(downloadId: Long): Boolean {
        return runCatching {
            val dm = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val query = DownloadManager.Query().setFilterById(downloadId)
            dm.query(query)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (statusIdx >= 0) {
                        return@runCatching cursor.getInt(statusIdx) == DownloadManager.STATUS_SUCCESSFUL
                    }
                }
                false
            } ?: false
        }.getOrDefault(false)
    }

    fun getInstalledVersionCode(): Long {
        return runCatching {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.packageManager.getPackageInfo(
                    activity.packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                activity.packageManager.getPackageInfo(activity.packageName, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
        }.getOrDefault(0L)
    }

    fun checkForUpdate(
        serverUrl: String,
        manual: Boolean = false,
        onStatus: ((String) -> Unit)? = null
    ) {
        val now = System.currentTimeMillis()
        if (!manual && lastCheckMs > 0L && now - lastCheckMs < CHECK_INTERVAL_MS) {
            return
        }
        lastCheckMs = now
        val cleanBase = serverUrl.trim().trimEnd('/')
        val installedCode = getInstalledVersionCode()
        if (manual) onStatus?.invoke("Checking for latest NEXUS release...")

        executor.execute {
            val fromServer = if (cleanBase.startsWith("https://")) {
                fetchFromServerApi(cleanBase)
            } else {
                null
            }
            val release = if (fromServer != null && fromServer.available && fromServer.versionCode > 0) {
                fromServer
            } else {
                fetchFromGitHubReleases()
            }

            mainHandler.post {
                if (activity.isFinishing || activity.isDestroyed) return@post
                if (release == null) {
                    if (manual) onStatus?.invoke("Could not reach update server right now.")
                    return@post
                }
                if (release.available && release.versionCode > installedCode) {
                    val sizeMb = if (release.sizeBytes > 0L) {
                        String.format("%.1f MB", release.sizeBytes / (1024.0 * 1024.0))
                    } else {
                        "latest APK"
                    }
                    onStatus?.invoke("Update ready: v${release.version} ($sizeMb)")
                    showUpdateDialog(release, sizeMb)
                } else if (manual) {
                    onStatus?.invoke("You're up to date (v${release.version.ifBlank { "latest" }}).")
                }
            }
        }
    }

    private fun fetchFromServerApi(cleanBase: String): NexusRemoteRelease? {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("$cleanBase/api/brawl/android/release?refresh=1")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4500
                readTimeout = 4500
            }
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val available = json.optBoolean("available", false)
            val directAsset = json.optString("directAssetUrl", "").trim()
            val relDownload = json.optString("downloadUrl", "").trim()
            val resolvedUrl = when {
                directAsset.startsWith("https://") -> directAsset
                relDownload.startsWith("/") -> "$cleanBase$relDownload"
                else -> "$cleanBase/api/brawl/download/nexus-brawl.apk"
            }
            NexusRemoteRelease(
                available = available,
                version = json.optString("version", ""),
                versionCode = json.optInt("versionCode", 0),
                filename = json.optString("filename", "NEXUS-latest.apk"),
                sizeBytes = json.optLong("sizeBytes", 0L),
                downloadUrl = resolvedUrl
            )
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun fetchFromGitHubReleases(): NexusRemoteRelease? {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(GITHUB_RELEASES_API)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 6000
                readTimeout = 6000
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "NEXUS-Android-Updater")
            }
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val releases = JSONArray(body)
            var best: NexusRemoteRelease? = null

            for (i in 0 until releases.length()) {
                val rel = releases.optJSONObject(i) ?: continue
                if (rel.optBoolean("draft", false)) continue
                val assets = rel.optJSONArray("assets") ?: continue

                var apkUrl = ""
                var apkName = ""
                var apkSize = 0L
                var metaUrl = ""

                for (j in 0 until assets.length()) {
                    val asset = assets.optJSONObject(j) ?: continue
                    val name = asset.optString("name", "")
                    val dl = asset.optString("browser_download_url", "")
                    if (name.endsWith(".apk", ignoreCase = true) && dl.startsWith("https://")) {
                        apkUrl = dl
                        apkName = name
                        apkSize = asset.optLong("size", 0L)
                    } else if (name.equals("release-metadata.json", ignoreCase = true) && dl.startsWith("https://")) {
                        metaUrl = dl
                    }
                }
                if (apkUrl.isBlank()) continue

                val tagName = rel.optString("tag_name", "")
                var version = parseVersionFromString(tagName).ifBlank {
                    parseVersionFromString(apkName)
                }
                var versionCode = parseVersionCodeFromSemver(version)

                if (metaUrl.isNotBlank()) {
                    val meta = fetchSmallJson(metaUrl)
                    if (meta != null) {
                        val mv = meta.optString("version", "").trim()
                        val mc = meta.optInt("versionCode", 0)
                        if (mv.isNotBlank()) version = mv
                        if (mc > 0) versionCode = mc
                    }
                }

                if (versionCode <= 0) continue
                val candidate = NexusRemoteRelease(
                    available = true,
                    version = version.ifBlank { "latest" },
                    versionCode = versionCode,
                    filename = apkName.ifBlank { "NEXUS-$version.apk" },
                    sizeBytes = apkSize,
                    downloadUrl = apkUrl
                )
                if (best == null || candidate.versionCode > best.versionCode) {
                    best = candidate
                }
            }
            best
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun fetchSmallJson(urlStr: String): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("User-Agent", "NEXUS-Android-Updater")
            }
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            JSONObject(body)
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun parseVersionFromString(raw: String): String {
        val match = Regex("(\\d+\\.\\d+\\.\\d+)").find(raw)
        return match?.groupValues?.get(1) ?: ""
    }

    private fun parseVersionCodeFromSemver(version: String): Int {
        val parts = version.split(".")
        if (parts.size < 3) return 0
        val maj = parts[0].toIntOrNull() ?: return 0
        val min = parts[1].toIntOrNull() ?: return 0
        val pat = parts[2].toIntOrNull() ?: return 0
        return maj * 100 + min * 10 + pat
    }

    private fun showUpdateDialog(release: NexusRemoteRelease, sizeLabel: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        AlertDialog.Builder(activity)
            .setTitle("NEXUS Update Available (v${release.version})")
            .setMessage(
                "A newer signed version of NEXUS ($sizeLabel) is ready. " +
                    "Tap Update Now to download and install it automatically — your account and data stay intact."
            )
            .setPositiveButton("Update Now") { _, _ -> startApkDownload(release) }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun startApkDownload(release: NexusRemoteRelease) {
        try {
            registerReceiverIfNeeded()
            val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return
            if (!dir.exists()) dir.mkdirs()
            dir.listFiles()?.forEach { f ->
                if (f.name.endsWith(".apk", ignoreCase = true)) {
                    runCatching { f.delete() }
                }
            }
            val safeName = release.filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .ifBlank { "NEXUS-${release.version}.apk" }
            val destFile = File(dir, safeName)
            pendingApkFile = destFile
            pendingVersion = release.version.ifBlank { "latest" }

            val req = DownloadManager.Request(Uri.parse(release.downloadUrl)).apply {
                setTitle("Updating NEXUS to v${release.version}")
                setDescription("Downloading signed Android APK...")
                setMimeType("application/vnd.android.package-archive")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationUri(Uri.fromFile(destFile))
            }
            val dm = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            activeDownloadId = dm.enqueue(req)
        } catch (_: Exception) {
            runCatching {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.downloadUrl)))
            }
        }
    }

    private fun promptInstallApk(apkFile: File) {
        if (activity.isFinishing || activity.isDestroyed) return
        val versionLabel = pendingVersion.ifBlank { apkFile.nameWithoutExtension.removePrefix("NEXUS-") }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            AlertDialog.Builder(activity)
                .setTitle("Allow NEXUS to Install Updates")
                .setMessage(
                    "Android needs one-time permission so NEXUS can launch the downloaded v$versionLabel update automatically."
                )
                .setPositiveButton("Allow") { _, _ ->
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}")
                    )
                    runCatching { activity.startActivity(intent) }
                }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        try {
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(installIntent)
        } catch (_: Exception) {
            // Ignore if installer activity is blocked
        }
    }

    private fun registerReceiverIfNeeded() {
        if (receiverRegistered) return
        val filter = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
        ContextCompat.registerReceiver(
            activity,
            downloadReceiver,
            filter,
            ContextCompat.RECEIVER_EXPORTED
        )
        receiverRegistered = true
    }

    fun destroy() {
        if (receiverRegistered) {
            runCatching { activity.unregisterReceiver(downloadReceiver) }
            receiverRegistered = false
        }
        executor.shutdownNow()
    }
}
