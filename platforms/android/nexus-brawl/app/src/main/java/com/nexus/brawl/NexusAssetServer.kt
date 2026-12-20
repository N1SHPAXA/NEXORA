package com.nexus.brawl

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Shared local asset server serving the bundled NEXUS web app (`assets/www/`)
 * and Stockfish 17.1 WASM engine (`assets/brawl/`) over https://appassets.androidplatform.net/
 * for BOTH MainActivity and the floating BRAWL overlay WebView.
 */
object NexusAssetServer {
    const val ASSET_HOST = "appassets.androidplatform.net"
    const val BUNDLED_START_URL = "https://$ASSET_HOST/"
    const val FLOATING_BRAWL_URL = "https://$ASSET_HOST/floating-brawl"

    fun hasBundledWebApp(context: Context): Boolean {
        return try {
            context.assets.open("www/index.html").use { true }
        } catch (_: IOException) {
            false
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
            val headers = mapOf("Cache-Control" to "no-store")
            WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, ByteArrayInputStream(bytes))
        } catch (_: IOException) {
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
                return try {
                    val stream = context.assets.open("brawl/$filename")
                    val mime = mimeTypeForPath(filename)
                    val enc = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json") "UTF-8" else null
                    val headers = mapOf(
                        "Cache-Control" to "public, max-age=31536000, immutable",
                        "Access-Control-Allow-Origin" to "*"
                    )
                    WebResourceResponse(mime, enc, 200, "OK", headers, stream)
                } catch (_: IOException) {
                    null
                }
            }
        }

        // Return clean JSON error if anything hits relative /api/* on the local asset origin
        if (normalized.startsWith("/api/")) {
            val body = """{"error":"Live NEXUS backend is currently unreachable."}""".toByteArray(Charsets.UTF_8)
            return WebResourceResponse(
                "application/json",
                "UTF-8",
                503,
                "Service Unavailable",
                emptyMap(),
                ByteArrayInputStream(body)
            )
        }

        val relAssetPath = normalized.trimStart('/')
        if (relAssetPath == "index.html") {
            return buildBundledIndexResponse(context, prefs)
        }

        try {
            val stream = context.assets.open("www/$relAssetPath")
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
            return WebResourceResponse(mime, enc, 200, "OK", mapOf("Cache-Control" to cacheControl), stream)
        } catch (_: IOException) {
            val lastSeg = normalized.substringAfterLast('/')
            if (!lastSeg.contains('.')) {
                return buildBundledIndexResponse(context, prefs)
            }
            return null
        }
    }
}
