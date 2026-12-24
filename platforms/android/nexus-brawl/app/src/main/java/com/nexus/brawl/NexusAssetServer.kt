package com.nexus.brawl

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Shared local asset server serving the bundled NEXORA web app (`assets/www/`)
 * and Stockfish 17.1 WASM engine (`assets/brawl/`) over https://appassets.androidplatform.net/
 * for BOTH MainActivity and the floating BRAWL overlay WebView.
 *
 * Also installs ServiceWorkerControllerCompat interception so Dedicated Web Workers
 * (such as Stockfish 17.1 WASM fetching `.wasm` from inside a Worker) never bypass
 * WebViewClient.shouldInterceptRequest on OEM Android System WebViews.
 */
object NexusAssetServer {
    private const val TAG = "NexusAssetServer"
    const val ASSET_HOST = "appassets.androidplatform.net"
    const val BUNDLED_START_URL = "https://$ASSET_HOST/"
    const val FLOATING_BRAWL_URL = "https://$ASSET_HOST/floating-brawl"

    @Volatile
    private var serviceWorkerHookInstalled = false

    fun hasBundledWebApp(context: Context): Boolean {
        return try {
            context.assets.open("www/index.html").use { true }
        } catch (_: IOException) {
            false
        }
    }

    /**
     * Ensures requests initiated from Web Workers / Service Workers on
     * https://appassets.androidplatform.net/ are routed through serveBundledAsset().
     * Without this, Stockfish's internal fetch("...wasm") can escape
     * WebViewClient.shouldInterceptRequest on some Android WebView builds.
     */
    fun ensureServiceWorkerInterception(context: Context, prefs: BrawlPrefs) {
        if (serviceWorkerHookInstalled) return
        val appContext = context.applicationContext
        if (!hasBundledWebApp(appContext)) return
        runCatching {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) {
                Log.w(TAG, "SERVICE_WORKER_BASIC_USAGE not supported on this WebView")
                return
            }
            val controller = ServiceWorkerControllerCompat.getInstance()
            if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)) {
                controller.setServiceWorkerClient(object : ServiceWorkerClientCompat() {
                    override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
                        val uri = request.url ?: return null
                        if (uri.scheme.equals("https", ignoreCase = true) &&
                            uri.host.equals(ASSET_HOST, ignoreCase = true)
                        ) {
                            return serveBundledAsset(appContext, prefs, uri)
                        }
                        return null
                    }
                })
                serviceWorkerHookInstalled = true
                Log.i(TAG, "Installed ServiceWorkerControllerCompat asset interceptor for $ASSET_HOST")
            }
        }.onFailure { err ->
            Log.w(TAG, "Failed to install ServiceWorker asset interceptor: ${err.message}")
        }
    }

    fun mimeTypeForPath(path: String): String {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "wasm" -> "application/wasm"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "mp3" -> "audio/mpeg"
            "wav" -> "audio/wav"
            "ogg" -> "audio/ogg"
            "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun assetLengthOrNull(context: Context, assetPath: String): Long? {
        return runCatching {
            context.assets.openFd(assetPath).use { fd ->
                if (fd.length > 0L) fd.length else null
            }
        }.getOrNull()
    }

    fun buildBundledIndexResponse(context: Context, prefs: BrawlPrefs): WebResourceResponse? {
        return try {
            val rawHtml = context.assets.open("www/index.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val configuredBase = prefs.load().serverUrl.trim().trimEnd('/')
            val injectScript = if (configuredBase.startsWith("https://")) {
                val wsBase = configuredBase.replaceFirst(Regex("^https://"), "wss://")
                "<script>window.__NEXUS_API_BASE__=${JSONObject.quote(configuredBase)};" +
                    "window.__NEXUS_WS_BASE__=${JSONObject.quote(wsBase)};</script>"
            } else {
                ""
            }
            val patched = if (injectScript.isNotEmpty() && rawHtml.contains("</head>", ignoreCase = true)) {
                rawHtml.replaceFirst(Regex("</head>", RegexOption.IGNORE_CASE), "$injectScript</head>")
            } else {
                rawHtml
            }
            val bytes = patched.toByteArray(Charsets.UTF_8)
            val headers = mapOf(
                "Cache-Control" to "no-store",
                "Content-Length" to bytes.size.toString(),
                "X-Content-Type-Options" to "nosniff"
            )
            WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, ByteArrayInputStream(bytes))
        } catch (err: IOException) {
            Log.e(TAG, "Failed to serve bundled index.html: ${err.message}")
            null
        }
    }

    fun serveBundledAsset(context: Context, prefs: BrawlPrefs, uri: Uri): WebResourceResponse? {
        val rawPath = uri.path ?: "/"
        if (rawPath.contains("..") || rawPath.contains('\\')) {
            return WebResourceResponse(
                "text/plain",
                "UTF-8",
                403,
                "Forbidden",
                emptyMap(),
                ByteArrayInputStream("Forbidden".toByteArray(Charsets.UTF_8))
            )
        }

        val normalized = if (rawPath.isBlank() || rawPath == "/") "/index.html" else rawPath

        // Serve Stockfish 17.1 WASM + JS from assets/brawl without duplicating the file in the APK
        if (normalized.startsWith("/stockfish/")) {
            val filename = normalized.removePrefix("/stockfish/")
            if (Regex("^[A-Za-z0-9._-]+$").matches(filename)) {
                val assetPath = "brawl/$filename"
                return try {
                    val stream = context.assets.open(assetPath)
                    val mime = mimeTypeForPath(filename)
                    val enc = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json") "UTF-8" else null
                    val headers = mutableMapOf(
                        "Cache-Control" to "public, max-age=31536000, immutable",
                        "Access-Control-Allow-Origin" to "*",
                        "Cross-Origin-Resource-Policy" to "same-origin",
                        "X-Content-Type-Options" to "nosniff"
                    )
                    assetLengthOrNull(context, assetPath)?.let { len ->
                        headers["Content-Length"] = len.toString()
                    }
                    WebResourceResponse(mime, enc, 200, "OK", headers, stream)
                } catch (err: IOException) {
                    Log.e(TAG, "Missing Stockfish asset $assetPath: ${err.message}")
                    null
                }
            }
        }

        // Return clean JSON error if anything hits relative /api/* on the local asset origin
        if (normalized.startsWith("/api/")) {
            val body = """{"error":"Live NEXORA backend is currently unreachable."}""".toByteArray(Charsets.UTF_8)
            return WebResourceResponse(
                "application/json",
                "UTF-8",
                503,
                "Service Unavailable",
                mapOf("Content-Length" to body.size.toString()),
                ByteArrayInputStream(body)
            )
        }

        val relAssetPath = normalized.trimStart('/')
        if (relAssetPath == "index.html") {
            return buildBundledIndexResponse(context, prefs)
        }

        val assetPath = "www/$relAssetPath"
        try {
            val stream = context.assets.open(assetPath)
            val mime = mimeTypeForPath(relAssetPath)
            val enc = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml") {
                "UTF-8"
            } else {
                null
            }
            val cacheControl = if (normalized.startsWith("/assets/")) {
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            }
            val headers = mutableMapOf(
                "Cache-Control" to cacheControl,
                "X-Content-Type-Options" to "nosniff"
            )
            assetLengthOrNull(context, assetPath)?.let { len ->
                headers["Content-Length"] = len.toString()
            }
            return WebResourceResponse(mime, enc, 200, "OK", headers, stream)
        } catch (_: IOException) {
            val lastSeg = normalized.substringAfterLast('/')
            if (!lastSeg.contains('.')) {
                return buildBundledIndexResponse(context, prefs)
            }
            Log.w(TAG, "Bundled asset not found: $assetPath")
            return null
        }
    }
}
