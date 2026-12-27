package com.nexus.brawl

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

data class NexusRemoteRelease(
    val available: Boolean,
    val version: String,
    val versionCode: Int,
    val filename: String,
    val sizeBytes: Long,
    val downloadUrl: String,
    val sha256: String = "",
    val certSha256: String = ""
)

class BrawlUpdateChecker(private val activity: AppCompatActivity) {

    companion object {
        private const val GITHUB_RELEASES_API =
            "https://api.github.com/repos/N1SHPAXA/NEXORA/releases?per_page=10"
        private const val CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000L
        private const val MAX_REDIRECTS = 8
        private const val MAX_RESUME_ATTEMPTS = 3
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 30_000
        private const val USER_AGENT = "NEXORA-Android-Updater/1.404.05"
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val downloadCancelled = AtomicBoolean(false)
    @Volatile
    private var downloadInProgress = false
    private var progressDialog: AlertDialog? = null
    private var progressBar: ProgressBar? = null
    private var progressLabel: TextView? = null
    private var verifiedPendingApk: File? = null
    private var pendingVersionLabel: String = ""
    private var waitingForInstallPermission = false
    private var lastCheckMs: Long = 0L

    private fun isNetworkAvailable(): Boolean {
        return runCatching {
            val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val network = cm.activeNetwork ?: return@runCatching false
            val caps = cm.getNetworkCapabilities(network) ?: return@runCatching false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        }.getOrDefault(true)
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

    fun getInstalledVersionName(): String {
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
            info.versionName.orEmpty()
        }.getOrDefault("")
    }

    private fun getInstalledCertSha256(): String {
        return runCatching {
            val sigBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = activity.packageManager.getPackageInfo(
                    activity.packageName,
                    PackageManager.GET_SIGNING_CERTIFICATES
                )
                info.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
            } else {
                @Suppress("DEPRECATION")
                val info = activity.packageManager.getPackageInfo(
                    activity.packageName,
                    PackageManager.GET_SIGNATURES
                )
                @Suppress("DEPRECATION")
                info.signatures?.firstOrNull()?.toByteArray()
            } ?: return@runCatching ""
            sha256Hex(sigBytes)
        }.getOrDefault("")
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(bytes).joinToString("") { "%02x".format(it) }
    }

    private fun sha256File(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(32 * 1024)
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun onResume() {
        if (waitingForInstallPermission && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            activity.packageManager.canRequestPackageInstalls()
        ) {
            waitingForInstallPermission = false
            val apk = verifiedPendingApk
            if (apk != null && apk.exists() && apk.length() > 1024L) {
                mainHandler.post { promptInstallApk(apk) }
            }
        }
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
        val installedVersion = getInstalledVersionName()
        if (manual) onStatus?.invoke("Checking for latest NEXORA release...")

        executor.execute {
            val release = resolveLatestRelease(cleanBase)
            mainHandler.post {
                if (activity.isFinishing || activity.isDestroyed) return@post
                if (release == null) {
                    if (manual) onStatus?.invoke("Could not reach update server right now.")
                    return@post
                }
                val isNewer = release.available && if (release.versionCode > 0 && installedCode > 0L) {
                    release.versionCode.toLong() > installedCode
                } else {
                    compareSemver(release.version, installedVersion) > 0
                }
                if (isNewer) {
                    val sizeMb = if (release.sizeBytes > 0L) {
                        String.format(Locale.US, "%.1f MB", release.sizeBytes / (1024.0 * 1024.0))
                    } else {
                        "latest APK"
                    }
                    onStatus?.invoke("Update ready: v${release.version} ($sizeMb)")
                    showUpdateDialog(release, sizeMb)
                } else if (manual) {
                    onStatus?.invoke("You're up to date (v${release.version.ifBlank { installedVersion.ifBlank { "latest" } }}).")
                }
            }
        }
    }

    fun downloadLatestNow(
        serverUrl: String,
        overrideRelease: NexusRemoteRelease? = null
    ) {
        if (downloadInProgress) {
            mainHandler.post { progressDialog?.show() }
            return
        }
        val cleanBase = serverUrl.trim().trimEnd('/')
        if (overrideRelease != null && overrideRelease.downloadUrl.startsWith("https://")) {
            startApkDownload(overrideRelease)
            return
        }
        showIndeterminateDialog("Finding latest signed NEXORA APK...")
        executor.execute {
            val release = resolveLatestRelease(cleanBase)
            mainHandler.post {
                dismissProgressDialog()
                if (activity.isFinishing || activity.isDestroyed) return@post
                if (release == null || !release.available || !release.downloadUrl.startsWith("https://")) {
                    showErrorDialog(
                        title = "Update Check Failed",
                        message = "Could not locate the latest signed NEXORA APK right now. Check your internet connection and tap Retry.",
                        onRetry = { downloadLatestNow(serverUrl, overrideRelease) },
                        fallbackBrowserUrl = "https://github.com/N1SHPAXA/NEXORA/releases"
                    )
                    return@post
                }
                startApkDownload(release)
            }
        }
    }

    fun downloadFromJsonPayload(serverUrl: String, rawJson: String?) {
        val parsed = runCatching {
            val json = JSONObject(rawJson?.takeIf { it.isNotBlank() } ?: "{}")
            val dl = json.optString("downloadUrl", "").trim()
            if (!dl.startsWith("https://")) return@runCatching null
            NexusRemoteRelease(
                available = true,
                version = json.optString("version", "latest").ifBlank { "latest" },
                versionCode = json.optInt("versionCode", 0),
                filename = json.optString("filename", "NEXORA-latest.apk").ifBlank { "NEXORA-latest.apk" },
                sizeBytes = json.optLong("sizeBytes", 0L),
                downloadUrl = dl,
                sha256 = json.optString("sha256", "").trim(),
                certSha256 = json.optString("certSha256", "").trim()
            )
        }.getOrNull()
        downloadLatestNow(serverUrl, parsed)
    }

    private fun resolveLatestRelease(cleanBase: String): NexusRemoteRelease? {
        val fromServer = if (cleanBase.startsWith("https://")) {
            fetchFromServerApi(cleanBase)
        } else {
            null
        }
        if (fromServer != null && fromServer.available && fromServer.downloadUrl.startsWith("https://")) {
            return fromServer
        }
        return fetchFromGitHubReleases()
    }

    private fun fetchFromServerApi(cleanBase: String): NexusRemoteRelease? {
        var conn: HttpURLConnection? = null
        return try {
            conn = openWithRedirects(
                urlStr = "$cleanBase/api/brawl/android/release?refresh=1",
                accept = "application/json",
                rangeStart = 0L,
                connectTimeoutMs = 5_000,
                readTimeoutMs = 6_000
            )
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val available = json.optBoolean("available", false)
            if (!available) return null
            val directAsset = json.optString("directAssetUrl", "").trim()
            val relDownload = json.optString("downloadUrl", "").trim()
            val resolvedUrl = when {
                directAsset.startsWith("https://") -> directAsset
                relDownload.startsWith("https://") -> relDownload
                relDownload.startsWith("/") -> "$cleanBase$relDownload"
                else -> "$cleanBase/api/brawl/download/nexus-brawl.apk"
            }
            NexusRemoteRelease(
                available = true,
                version = json.optString("version", ""),
                versionCode = json.optInt("versionCode", 0),
                filename = json.optString("filename", "NEXORA-latest.apk"),
                sizeBytes = json.optLong("sizeBytes", 0L),
                downloadUrl = resolvedUrl,
                sha256 = json.optString("sha256", "").trim(),
                certSha256 = json.optString("certSha256", "").trim()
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
            conn = openWithRedirects(
                urlStr = GITHUB_RELEASES_API,
                accept = "application/vnd.github+json",
                rangeStart = 0L,
                connectTimeoutMs = 7_000,
                readTimeoutMs = 8_000
            )
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val releases = JSONArray(body)
            var best: NexusRemoteRelease? = null
            var bestPublishedAt = ""

            for (i in 0 until releases.length()) {
                val rel = releases.optJSONObject(i) ?: continue
                if (rel.optBoolean("draft", false)) continue
                val assets = rel.optJSONArray("assets") ?: continue

                var apkUrl = ""
                var apkName = ""
                var apkSize = 0L
                var apkSha256 = ""
                var metaUrl = ""

                for (j in 0 until assets.length()) {
                    val asset = assets.optJSONObject(j) ?: continue
                    val name = asset.optString("name", "")
                    val dl = asset.optString("browser_download_url", "")
                    if (name.endsWith(".apk", ignoreCase = true) && dl.startsWith("https://")) {
                        apkUrl = dl
                        apkName = name
                        apkSize = asset.optLong("size", 0L)
                        val digest = asset.optString("digest", "")
                        if (digest.startsWith("sha256:")) {
                            apkSha256 = digest.removePrefix("sha256:").trim()
                        }
                    } else if (name.equals("release-metadata.json", ignoreCase = true) && dl.startsWith("https://")) {
                        metaUrl = dl
                    }
                }
                if (apkUrl.isBlank()) continue

                val tagName = rel.optString("tag_name", "")
                val publishedAt = rel.optString("published_at", "")
                var version = parseVersionFromString(tagName).ifBlank {
                    parseVersionFromString(apkName)
                }
                var versionCode = 0
                var certSha256 = ""

                if (metaUrl.isNotBlank()) {
                    val meta = fetchSmallJson(metaUrl)
                    if (meta != null) {
                        val mv = meta.optString("version", "").trim()
                        val mc = meta.optInt("versionCode", 0)
                        val ms = meta.optString("sha256", "").trim()
                        val mcert = meta.optString("certSha256", "").trim()
                        if (mv.isNotBlank()) version = mv
                        if (mc > 0) versionCode = mc
                        if (ms.isNotBlank()) apkSha256 = ms
                        if (mcert.isNotBlank()) certSha256 = mcert
                    }
                }

                val candidate = NexusRemoteRelease(
                    available = true,
                    version = version.ifBlank { "latest" },
                    versionCode = versionCode,
                    filename = apkName.ifBlank { "NEXORA-$version.apk" },
                    sizeBytes = apkSize,
                    downloadUrl = apkUrl,
                    sha256 = apkSha256,
                    certSha256 = certSha256
                )
                val isNewer = when {
                    best == null -> true
                    candidate.versionCode > 0 && best.versionCode > 0 && candidate.versionCode != best.versionCode ->
                        candidate.versionCode > best.versionCode
                    candidate.version.isNotBlank() && best.version.isNotBlank() -> {
                        val cmp = compareSemver(candidate.version, best.version)
                        when {
                            cmp != 0 -> cmp > 0
                            publishedAt != bestPublishedAt -> publishedAt > bestPublishedAt
                            else -> candidate.filename.startsWith("NEXORA-", ignoreCase = true) &&
                                !best.filename.startsWith("NEXORA-", ignoreCase = true)
                        }
                    }
                    else -> publishedAt > bestPublishedAt
                }
                if (isNewer) {
                    best = candidate
                    bestPublishedAt = publishedAt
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
            conn = openWithRedirects(
                urlStr = urlStr,
                accept = "application/json",
                rangeStart = 0L,
                connectTimeoutMs = 6_000,
                readTimeoutMs = 7_000
            )
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            JSONObject(body)
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /**
     * Opens an HTTPS URL while explicitly following 301/302/303/307/308 redirects across hosts
     * (e.g. github.com -> release-assets.githubusercontent.com) and preserving Range headers.
     */
    private fun openWithRedirects(
        urlStr: String,
        accept: String,
        rangeStart: Long,
        connectTimeoutMs: Int = CONNECT_TIMEOUT_MS,
        readTimeoutMs: Int = READ_TIMEOUT_MS
    ): HttpURLConnection {
        var current = urlStr
        repeat(MAX_REDIRECTS) {
            val url = URL(current)
            if (!url.protocol.equals("https", ignoreCase = true)) {
                throw IOException("Refused insecure redirect to non-HTTPS URL.")
            }
            val conn = (url.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Accept", accept)
                setRequestProperty("Accept-Encoding", "identity")
                if (rangeStart > 0L) {
                    setRequestProperty("Range", "bytes=$rangeStart-")
                }
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")?.trim()
                conn.disconnect()
                if (loc.isNullOrBlank()) {
                    throw IOException("Server returned redirect ($code) without Location header.")
                }
                current = URL(url, loc).toString()
                return@repeat
            }
            return conn
        }
        throw IOException("Too many redirects while downloading APK.")
    }

    private fun parseVersionFromString(raw: String): String {
        val match = Regex("(\\d+\\.\\d+(?:\\.\\d+)?)").find(raw)
        return match?.groupValues?.get(1) ?: ""
    }

    private fun compareSemver(a: String, b: String): Int {
        val pa = parseVersionFromString(a).split(".").mapNotNull { it.toIntOrNull() }
        val pb = parseVersionFromString(b).split(".").mapNotNull { it.toIntOrNull() }
        if (pa.isEmpty() || pb.isEmpty()) return 0
        val maxLen = maxOf(pa.size, pb.size)
        for (i in 0 until maxLen) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }

    private fun showUpdateDialog(release: NexusRemoteRelease, sizeLabel: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        AlertDialog.Builder(activity)
            .setTitle("NEXORA Update Available (v${release.version})")
            .setMessage(
                "A newer signed version of NEXORA ($sizeLabel) is ready. " +
                    "Tap Update Now to download, verify, and install it — your account and data stay intact."
            )
            .setPositiveButton("Update Now") { _, _ -> startApkDownload(release) }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun showIndeterminateDialog(text: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        dismissProgressDialog()
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
        }
        val label = TextView(activity).apply {
            this.text = text
            setPadding(0, (10 * activity.resources.displayMetrics.density).toInt(), 0, 0)
        }
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad / 2)
            addView(bar)
            addView(label)
        }
        progressBar = bar
        progressLabel = label
        progressDialog = AlertDialog.Builder(activity)
            .setTitle("NEXORA Updater")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancel") { _, _ ->
                downloadCancelled.set(true)
            }
            .show()
    }

    private fun updateProgressUi(downloadedBytes: Long, totalBytes: Long, statusText: String? = null) {
        mainHandler.post {
            if (activity.isFinishing || activity.isDestroyed) return@post
            val bar = progressBar ?: return@post
            val label = progressLabel ?: return@post
            if (statusText != null) {
                bar.isIndeterminate = true
                label.text = statusText
                return@post
            }
            if (totalBytes > 0L) {
                val pct = ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                bar.isIndeterminate = false
                bar.max = 100
                bar.progress = pct
                val dlMb = downloadedBytes / (1024.0 * 1024.0)
                val totMb = totalBytes / (1024.0 * 1024.0)
                label.text = String.format(Locale.US, "Downloading APK... %d%% (%.1f / %.1f MB)", pct, dlMb, totMb)
            } else {
                bar.isIndeterminate = true
                val dlMb = downloadedBytes / (1024.0 * 1024.0)
                label.text = String.format(Locale.US, "Downloading APK... %.1f MB", dlMb)
            }
        }
    }

    private fun dismissProgressDialog() {
        runCatching { progressDialog?.dismiss() }
        progressDialog = null
        progressBar = null
        progressLabel = null
    }

    private fun showErrorDialog(
        title: String,
        message: String,
        onRetry: () -> Unit,
        fallbackBrowserUrl: String?
    ) {
        if (activity.isFinishing || activity.isDestroyed) return
        val builder = AlertDialog.Builder(activity)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("Retry") { _, _ -> onRetry() }
            .setNegativeButton("Close", null)
        if (!fallbackBrowserUrl.isNullOrBlank() && fallbackBrowserUrl.startsWith("https://")) {
            builder.setNeutralButton("Open in Browser") { _, _ ->
                runCatching {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallbackBrowserUrl)))
                }
            }
        }
        builder.show()
    }

    private fun hasEnoughStorage(dir: File, requiredBytes: Long): Boolean {
        return runCatching {
            val stats = StatFs(dir.absolutePath)
            val needed = if (requiredBytes > 0L) requiredBytes + 12L * 1024L * 1024L else 40L * 1024L * 1024L
            stats.availableBytes >= needed
        }.getOrDefault(true)
    }

    private fun startApkDownload(release: NexusRemoteRelease) {
        if (downloadInProgress) return
        if (!isNetworkAvailable()) {
            showErrorDialog(
                title = "No Internet Connection",
                message = "NEXORA could not download v${release.version} because your device appears offline. Reconnect and tap Retry.",
                onRetry = { startApkDownload(release) },
                fallbackBrowserUrl = null
            )
            return
        }

        val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        if (dir == null) {
            showErrorDialog(
                title = "Storage Unavailable",
                message = "Android could not access app download storage. Free up storage or open the APK link in your browser.",
                onRetry = { startApkDownload(release) },
                fallbackBrowserUrl = release.downloadUrl
            )
            return
        }
        if (!dir.exists()) dir.mkdirs()

        if (!hasEnoughStorage(dir, release.sizeBytes)) {
            showErrorDialog(
                title = "Not Enough Storage",
                message = "Please free at least 40 MB of storage space before downloading NEXORA v${release.version}.",
                onRetry = { startApkDownload(release) },
                fallbackBrowserUrl = null
            )
            return
        }

        val safeName = release.filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
            .ifBlank { "NEXORA-${release.version}.apk" }
        val finalFile = File(dir, safeName)
        val partFile = File(dir, "$safeName.part")
        pendingVersionLabel = release.version.ifBlank { "latest" }
        downloadCancelled.set(false)
        downloadInProgress = true
        showIndeterminateDialog("Connecting to verified NEXORA release...")

        executor.execute {
            try {
                // Download with explicit redirect following + byte-range resume on transient drops
                var downloaded = if (partFile.exists()) partFile.length() else 0L
                var totalBytes = release.sizeBytes
                var attempt = 0

                while (true) {
                    if (downloadCancelled.get()) throw IOException("CANCELLED")
                    var conn: HttpURLConnection? = null
                    try {
                        val useRange = downloaded > 0L
                        conn = openWithRedirects(
                            urlStr = release.downloadUrl,
                            accept = "application/vnd.android.package-archive, application/octet-stream, */*",
                            rangeStart = if (useRange) downloaded else 0L
                        )
                        val code = conn.responseCode
                        if (code == 416) {
                            // Existing partial file is already invalid or larger than server file; restart cleanly
                            partFile.delete()
                            downloaded = 0L
                            if (attempt++ >= MAX_RESUME_ATTEMPTS) {
                                throw IOException("Server rejected resumed download range (HTTP 416).")
                            }
                            continue
                        }
                        if (code !in listOf(200, 206)) {
                            throw IOException("Download server returned HTTP $code ${conn.responseMessage ?: ""}".trim())
                        }

                        val contentType = conn.contentType?.lowercase() ?: ""
                        if (contentType.contains("text/html") || contentType.contains("application/json")) {
                            throw IOException("Server returned an error page instead of an APK file.")
                        }

                        val resuming = useRange && code == 206
                        if (!resuming) {
                            downloaded = 0L
                            totalBytes = if (conn.contentLengthLong > 0L) conn.contentLengthLong else release.sizeBytes
                        } else if (totalBytes <= 0L && conn.contentLengthLong > 0L) {
                            totalBytes = downloaded + conn.contentLengthLong
                        }

                        BufferedInputStream(conn.inputStream, 32 * 1024).use { input ->
                            FileOutputStream(partFile, resuming).use { out ->
                                val buf = ByteArray(32 * 1024)
                                var lastUiUpdate = 0L
                                while (true) {
                                    if (downloadCancelled.get()) throw IOException("CANCELLED")
                                    val read = input.read(buf)
                                    if (read == -1) break
                                    out.write(buf, 0, read)
                                    downloaded += read
                                    val now = System.currentTimeMillis()
                                    if (now - lastUiUpdate >= 120L) {
                                        lastUiUpdate = now
                                        updateProgressUi(downloaded, totalBytes)
                                    }
                                }
                                out.flush()
                            }
                        }
                        break
                    } catch (e: IOException) {
                        if (e.message == "CANCELLED") throw e
                        if (attempt++ >= MAX_RESUME_ATTEMPTS ||
                            e.message?.startsWith("Download server returned HTTP 4") == true ||
                            e.message?.startsWith("Server returned an error page") == true
                        ) {
                            throw e
                        }
                        updateProgressUi(downloaded, totalBytes, "Connection interrupted — resuming (attempt ${attempt + 1})...")
                        runCatching { Thread.sleep(1000L * attempt) }
                    } finally {
                        conn?.disconnect()
                    }
                }

                if (downloadCancelled.get()) throw IOException("CANCELLED")

                updateProgressUi(downloaded, totalBytes, "Verifying APK integrity & signature...")

                // 1. Byte count check
                if (partFile.length() < 1024L || (totalBytes > 0L && partFile.length() != totalBytes)) {
                    throw IOException("Downloaded APK is incomplete (${partFile.length()} of $totalBytes bytes). Tap Retry to finish.")
                }

                // 2. ZIP / APK magic header check ("PK\x03\x04")
                val magic = ByteArray(4)
                FileInputStream(partFile).use { it.read(magic) }
                if (magic[0] != 0x50.toByte() || magic[1] != 0x4B.toByte()) {
                    partFile.delete()
                    throw IOException("Downloaded file is not a valid Android APK package.")
                }

                // 3. SHA-256 verification when metadata provides checksum
                if (release.sha256.isNotBlank()) {
                    val actualSha = sha256File(partFile)
                    if (!actualSha.equals(release.sha256, ignoreCase = true)) {
                        partFile.delete()
                        throw IOException("APK checksum mismatch — file may be corrupted. Tap Retry to download a clean copy.")
                    }
                }

                // 4. Move verified temp file into final APK slot
                if (finalFile.exists()) finalFile.delete()
                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }

                // 5. Verify Android package ID & signing identity compatibility before launching installer
                val archiveInfo = runCatching {
                    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        PackageManager.GET_SIGNING_CERTIFICATES
                    } else {
                        @Suppress("DEPRECATION")
                        PackageManager.GET_SIGNATURES
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        activity.packageManager.getPackageArchiveInfo(
                            finalFile.absolutePath,
                            PackageManager.PackageInfoFlags.of(flags.toLong())
                        )
                    } else {
                        @Suppress("DEPRECATION")
                        activity.packageManager.getPackageArchiveInfo(finalFile.absolutePath, flags)
                    }
                }.getOrNull()

                if (archiveInfo == null) {
                    finalFile.delete()
                    throw IOException("Android could not parse the downloaded APK package.")
                }
                if (archiveInfo.packageName != activity.packageName) {
                    finalFile.delete()
                    throw IOException("Package ID mismatch (${archiveInfo.packageName}). Refused to install to protect your data.")
                }

                val installedCert = getInstalledCertSha256()
                val archiveCert = runCatching {
                    val bytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        archiveInfo.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
                    } else {
                        @Suppress("DEPRECATION")
                        archiveInfo.signatures?.firstOrNull()?.toByteArray()
                    }
                    if (bytes != null) sha256Hex(bytes) else ""
                }.getOrDefault("")

                if (installedCert.isNotBlank() && archiveCert.isNotBlank() &&
                    !installedCert.equals(archiveCert, ignoreCase = true)
                ) {
                    finalFile.delete()
                    throw IOException("Signing certificate mismatch. Update aborted so your existing app data stays safe.")
                }

                verifiedPendingApk = finalFile
                downloadInProgress = false
                mainHandler.post {
                    dismissProgressDialog()
                    promptInstallApk(finalFile)
                }
            } catch (err: Exception) {
                downloadInProgress = false
                val cancelled = err.message == "CANCELLED"
                mainHandler.post {
                    dismissProgressDialog()
                    if (cancelled || activity.isFinishing || activity.isDestroyed) return@post
                    val friendly = when (err) {
                        is UnknownHostException -> "Could not reach download server. Check your internet connection or DNS."
                        is SocketTimeoutException -> "Download timed out on a slow connection. Tap Retry to resume where it left off."
                        else -> err.message ?: "APK download failed. Please retry."
                    }
                    showErrorDialog(
                        title = "APK Download Failed",
                        message = friendly,
                        onRetry = { startApkDownload(release) },
                        fallbackBrowserUrl = release.downloadUrl
                    )
                }
            }
        }
    }

    private fun promptInstallApk(apkFile: File) {
        if (activity.isFinishing || activity.isDestroyed) return
        val versionLabel = pendingVersionLabel.ifBlank { apkFile.nameWithoutExtension.removePrefix("NEXORA-").removePrefix("NEXUS-") }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            waitingForInstallPermission = true
            AlertDialog.Builder(activity)
                .setTitle("Allow NEXORA to Install Updates")
                .setMessage(
                    "Android needs one-time permission to install the verified v$versionLabel update. Your download is saved and will launch automatically when you return."
                )
                .setPositiveButton("Allow") { _, _ ->
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}")
                    )
                    runCatching { activity.startActivity(intent) }
                }
                .setNegativeButton("Cancel") { _, _ -> waitingForInstallPermission = false }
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
        } catch (e: Exception) {
            showErrorDialog(
                title = "Installer Could Not Open",
                message = "The verified APK was downloaded, but Android blocked the installer (${e.message ?: "unknown error"}). You can retry or open the release link in your browser.",
                onRetry = { promptInstallApk(apkFile) },
                fallbackBrowserUrl = "https://github.com/N1SHPAXA/NEXORA/releases"
            )
        }
    }

    fun destroy() {
        downloadCancelled.set(true)
        dismissProgressDialog()
        executor.shutdownNow()
    }
}
