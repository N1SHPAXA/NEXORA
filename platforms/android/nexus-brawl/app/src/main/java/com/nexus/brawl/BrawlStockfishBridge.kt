package com.nexus.brawl

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Runs local Stockfish 17.1 WASM + synced sharedCore.js inside a low-overhead offscreen Android WebView.
 * Automatically suspends its WebView Worker when BRAWL stops or the screen turns off to minimize battery/RAM.
 */
class BrawlStockfishBridge(private val context: Context) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val seq = AtomicLong(0L)
    private var webView: WebView? = null
    private var pageReady = false
    private val pendingLatch = AtomicReference<Pair<String, CountDownLatch>?>(null)
    private val pendingResult = AtomicReference<String?>(null)

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView() {
        if (webView != null) return
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                val assetLoader = WebViewAssetLoader.Builder()
                    .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
                    .build()

                val wv = WebView(context.applicationContext)
                wv.settings.javaScriptEnabled = true
                wv.settings.domStorageEnabled = true
                wv.settings.allowFileAccess = false

                wv.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: WebResourceRequest
                    ): WebResourceResponse? {
                        val resp = assetLoader.shouldInterceptRequest(request.url)
                        if (resp != null && request.url.path?.endsWith(".wasm") == true) {
                            resp.mimeType = "application/wasm"
                        }
                        return resp
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        pageReady = true
                        latch.countDown()
                    }
                }

                wv.addJavascriptInterface(object {
                    @JavascriptInterface
                    fun onAnalysisResult(reqId: String, json: String) {
                        val active = pendingLatch.get()
                        if (active != null && active.first == reqId) {
                            pendingResult.set(json)
                            active.second.countDown()
                        }
                    }
                }, "NexusBrawlBridge")

                wv.loadUrl("https://appassets.androidplatform.net/assets/brawl/engine.html")
                webView = wv
            } catch (_: Exception) {
                latch.countDown()
            }
        }
        latch.await(2500, TimeUnit.MILLISECONDS)
    }

    fun analyzeBlocking(
        fen: String,
        bot: BrawlBotInfo,
        personality: String,
        movetimeMs: Long
    ): BrawlSuggestion? {
        ensureWebView()
        val wv = webView
        if (wv != null && pageReady) {
            val reqId = seq.incrementAndGet().toString()
            val latch = CountDownLatch(1)
            pendingResult.set(null)
            pendingLatch.set(Pair(reqId, latch))

            val payload = JSONObject().apply {
                put("fen", fen)
                put("botId", bot.id)
                put("personality", personality)
                put("multiPv", 3)
                put("movetimeMs", movetimeMs.coerceIn(280L, 2600L))
            }.toString()

            mainHandler.post {
                val safePayload = JSONObject.quote(payload)
                wv.evaluateJavascript("window.startAnalysis('$reqId', $safePayload);", null)
            }

            latch.await(movetimeMs + 1400L, TimeUnit.MILLISECONDS)
            pendingLatch.set(null)

            val rawJson = pendingResult.getAndSet(null)
            if (!rawJson.isNullOrEmpty()) {
                val parsed = parseWasmJson(rawJson)
                if (parsed != null) return parsed
            }
        }

        // Fallback seamlessly to pure Kotlin tactical search so Android works 100% offline even if WASM asset is absent
        return BrawlChessCore.evaluateLocally(fen, bot, personality)
    }

    private fun parseWasmJson(raw: String): BrawlSuggestion? {
        return try {
            val json = JSONObject(raw)
            if (!json.optBoolean("valid", false) || json.optBoolean("fallbackNeeded", false)) {
                return null
            }
            val uci = json.optString("bestMoveUci", "")
            val from = json.optString("from", if (uci.length >= 2) uci.substring(0, 2) else "")
            val to = json.optString("to", if (uci.length >= 4) uci.substring(2, 4) else "")
            if (from.length != 2 || to.length != 2) return null

            val pvList = mutableListOf<String>()
            val pvArr = json.optJSONArray("pvSan")
            if (pvArr != null) {
                for (i in 0 until pvArr.length()) {
                    pvList.add(pvArr.optString(i))
                }
            }

            val topList = mutableListOf<CandidateMove>()
            val topArr = json.optJSONArray("topMoves")
            if (topArr != null) {
                for (i in 0 until topArr.length()) {
                    val m = topArr.optJSONObject(i) ?: continue
                    val mpv = mutableListOf<String>()
                    val mpvArr = m.optJSONArray("pvSan")
                    if (mpvArr != null) {
                        for (j in 0 until mpvArr.length()) mpv.add(mpvArr.optString(j))
                    }
                    topList.add(
                        CandidateMove(
                            uci = m.optString("uci"),
                            san = m.optString("san"),
                            from = m.optString("from"),
                            to = m.optString("to"),
                            evalLabel = m.optString("evalLabel", "0.00"),
                            pvSan = mpv
                        )
                    )
                }
            }

            val wdlObj = json.optJSONObject("wdl")
            val wdl = if (wdlObj != null) {
                Triple(wdlObj.optInt("white", 33), wdlObj.optInt("draw", 34), wdlObj.optInt("black", 33))
            } else null

            BrawlSuggestion(
                uci = uci,
                san = json.optString("bestMoveSan", uci),
                from = from,
                to = to,
                evaluationText = json.optString("evalLabel", "0.00"),
                depth = json.optInt("depth", 1),
                computeMs = json.optInt("computeMs", 0),
                engineSource = json.optString("engineSource", "android-stockfish-wasm"),
                explanation = json.optString("explanation", ""),
                pvSan = pvList,
                topMoves = topList,
                wdl = wdl,
                legalMovesCount = json.optInt("legalMovesCount", 0)
            )
        } catch (_: Exception) {
            null
        }
    }

    fun stop() {
        mainHandler.post {
            webView?.evaluateJavascript("window.stopAnalysis && window.stopAnalysis();", null)
        }
    }

    fun suspend() {
        mainHandler.post {
            webView?.evaluateJavascript("window.suspendEngine && window.suspendEngine();", null)
        }
    }

    fun destroy() {
        mainHandler.post {
            webView?.evaluateJavascript("window.suspendEngine && window.suspendEngine();", null)
            webView?.destroy()
            webView = null
            pageReady = false
        }
    }
}
