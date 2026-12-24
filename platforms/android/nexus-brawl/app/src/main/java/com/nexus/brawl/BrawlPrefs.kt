package com.nexus.brawl

import android.content.Context
import android.content.SharedPreferences
import kotlin.math.roundToLong

enum class WhichPlay {
    WHICH_WHITE,
    WHICH_BLACK,
    @Deprecated("Migrated automatically to WHICH_WHITE so only WHITE and BLACK exist.")
    AUTO_SIDE
}

data class BrawlState(
    val sessionId: String = BrawlPrefs.DEFAULT_SESSION_ID,
    val updatedAtMs: Long = 0L,
    val serverUrl: String = BrawlPrefs.DEFAULT_SERVER_URL,
    val serverFallbackEnabled: Boolean = false,
    val active: Boolean = false,
    val scanning: Boolean = false,
    val whichPlay: WhichPlay = WhichPlay.WHICH_WHITE,
    val botId: String = "bot_strategist_1800",
    val personality: String = "balanced",
    val timeLoopMs: Long = 650L,
    val overlayEnabled: Boolean = true,
    val overlayOpacity: Float = 0.94f,
    val strictFairPlay: Boolean = false,
    val fairPlayContext: String = "analysis",
    val screenVisionConsentAccepted: Boolean = false,
    val buttonXPercent: Float = -1f,
    val buttonYPercent: Float = -1f,
    val panelWidthDp: Int = 328,
    val panelHeightDp: Int = 460,
    val floatingLogoEnabled: Boolean = false,
    val floatingLogoTempHidden: Boolean = false,
    val dualLaunchEnabled: Boolean = true,
    val responseDelayMs: Long = 1000L
)

class BrawlPrefs(context: Context) {
    companion object {
        const val DEFAULT_SESSION_ID = "nexus-brawl-primary"
        const val DEFAULT_SERVER_URL = "https://ais-pre-uhcuy4db6toy6okh2cjpac-251945026274.asia-southeast1.run.app"
        private const val PREV_DEFAULT_SERVER_URL = "https://ais-pre-5w22m4r4hl24kdphdmufde-353134467603.asia-east1.run.app"
        private const val OLD_DEFAULT_SERVER_URL = "https://ais-pre-5lnv5cuj6wucfmrebvbon2-406899946833.asia-northeast1.run.app"
        private const val LEGACY_SERVER_URL = "https://ais-pre-w5j5bcq4eeiqppttw2g3jo-847575034983.asia-east1.run.app"
        private const val PREV_LEGACY_SERVER_URL = "https://ais-pre-b3vhk4spsnmyljhdjzs6f7-847575034983.asia-east1.run.app"

        const val MIN_RESPONSE_DELAY_MS = 250L
        const val MAX_RESPONSE_DELAY_MS = 3000L
        const val RESPONSE_DELAY_STEP_MS = 50L
        val RESPONSE_DELAY_OPTIONS_MS = longArrayOf(250L, 500L, 1000L, 1500L, 2000L, 3000L)

        const val MIN_SCAN_INTERVAL_MS = 250L
        const val MAX_SCAN_INTERVAL_MS = 15000L
        const val SCAN_INTERVAL_STEP_MS = 50L

        fun clampScanIntervalMs(rawMs: Long): Long {
            val clamped = rawMs.coerceIn(MIN_SCAN_INTERVAL_MS, MAX_SCAN_INTERVAL_MS)
            val rounded = ((clamped.toDouble() / SCAN_INTERVAL_STEP_MS.toDouble()).roundToLong() * SCAN_INTERVAL_STEP_MS)
            return rounded.coerceIn(MIN_SCAN_INTERVAL_MS, MAX_SCAN_INTERVAL_MS)
        }

        fun clampResponseDelayMs(rawMs: Long): Long {
            val clamped = rawMs.coerceIn(MIN_RESPONSE_DELAY_MS, MAX_RESPONSE_DELAY_MS)
            val rounded = ((clamped.toDouble() / RESPONSE_DELAY_STEP_MS.toDouble()).roundToLong() * RESPONSE_DELAY_STEP_MS)
            return rounded.coerceIn(MIN_RESPONSE_DELAY_MS, MAX_RESPONSE_DELAY_MS)
        }

        fun snapResponseDelayMs(rawMs: Long): Long = clampResponseDelayMs(rawMs)
    }

    private val isDebugBuild: Boolean =
        (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0

    private val prefs: SharedPreferences =
        context.getSharedPreferences("nexus_brawl_prefs_v2", Context.MODE_PRIVATE)

    fun isAllowedServerUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.startsWith("https://")) return true
        if (!isDebugBuild) return false
        return trimmed.startsWith("http://localhost") ||
            trimmed.startsWith("http://127.0.0.1") ||
            trimmed.startsWith("http://10.0.2.2")
    }

    @Suppress("DEPRECATION")
    fun normalizeWhichPlay(side: WhichPlay): WhichPlay =
        if (side == WhichPlay.WHICH_BLACK) WhichPlay.WHICH_BLACK else WhichPlay.WHICH_WHITE

    @Suppress("DEPRECATION")
    fun load(): BrawlState {
        val sideName = prefs.getString("whichPlay", WhichPlay.WHICH_WHITE.name) ?: WhichPlay.WHICH_WHITE.name
        val rawSide = runCatching { WhichPlay.valueOf(sideName) }.getOrDefault(WhichPlay.WHICH_WHITE)
        val side = normalizeWhichPlay(rawSide)
        if (rawSide == WhichPlay.AUTO_SIDE) {
            prefs.edit().putString("whichPlay", side.name).apply()
        }

        val sessionId = prefs.getString("sessionId", DEFAULT_SESSION_ID)?.trim().takeUnless { it.isNullOrBlank() }
            ?: DEFAULT_SESSION_ID
        val storedUrl = prefs.getString("serverUrl", DEFAULT_SERVER_URL)?.trim()?.trimEnd('/')
        val resolvedUrl = when {
            storedUrl.isNullOrBlank() -> DEFAULT_SERVER_URL
            storedUrl.equals(PREV_DEFAULT_SERVER_URL, ignoreCase = true) ||
                storedUrl.equals(OLD_DEFAULT_SERVER_URL, ignoreCase = true) ||
                storedUrl.equals(LEGACY_SERVER_URL, ignoreCase = true) ||
                storedUrl.equals(PREV_LEGACY_SERVER_URL, ignoreCase = true) -> {
                prefs.edit().putString("serverUrl", DEFAULT_SERVER_URL).apply()
                DEFAULT_SERVER_URL
            }
            isAllowedServerUrl(storedUrl) -> storedUrl
            else -> DEFAULT_SERVER_URL
        }
        return BrawlState(
            sessionId = sessionId,
            updatedAtMs = prefs.getLong("updatedAtMs", 0L),
            serverUrl = resolvedUrl,
            serverFallbackEnabled = prefs.getBoolean("serverFallbackEnabled", false),
            active = prefs.getBoolean("active", false),
            scanning = prefs.getBoolean("scanning", false),
            whichPlay = side,
            botId = prefs.getString("botId", "bot_strategist_1800") ?: "bot_strategist_1800",
            personality = prefs.getString("personality", "balanced") ?: "balanced",
            timeLoopMs = clampScanIntervalMs(prefs.getLong("timeLoopMs", 650L)),
            overlayEnabled = prefs.getBoolean("overlayEnabled", true),
            overlayOpacity = prefs.getFloat("overlayOpacity", 0.94f).coerceIn(0.25f, 1.0f),
            strictFairPlay = prefs.getBoolean("strictFairPlay", false),
            fairPlayContext = prefs.getString("fairPlayContext", "analysis") ?: "analysis",
            screenVisionConsentAccepted = prefs.getBoolean("screenVisionConsentAccepted", false),
            buttonXPercent = prefs.getFloat("buttonXPercent", -1f),
            buttonYPercent = prefs.getFloat("buttonYPercent", -1f),
            panelWidthDp = prefs.getInt("panelWidthDp", 328).coerceIn(284, 480),
            panelHeightDp = prefs.getInt("panelHeightDp", 460).coerceIn(320, 760),
            floatingLogoEnabled = prefs.getBoolean("floatingLogoEnabled", false),
            floatingLogoTempHidden = prefs.getBoolean("floatingLogoTempHidden", false),
            dualLaunchEnabled = prefs.getBoolean("dualLaunchEnabled", true),
            responseDelayMs = clampResponseDelayMs(prefs.getLong("responseDelayMs", 1000L))
        )
    }

    fun save(state: BrawlState) {
        val nextUpdatedAt = if (state.updatedAtMs > 0L) state.updatedAtMs else System.currentTimeMillis()
        val safeSide = normalizeWhichPlay(state.whichPlay)
        prefs.edit()
            .putString("sessionId", state.sessionId.ifBlank { DEFAULT_SESSION_ID })
            .putLong("updatedAtMs", nextUpdatedAt)
            .putString("serverUrl", state.serverUrl.trim().trimEnd('/'))
            .putBoolean("serverFallbackEnabled", state.serverFallbackEnabled)
            .putBoolean("active", state.active)
            .putBoolean("scanning", state.scanning)
            .putString("whichPlay", safeSide.name)
            .putString("botId", state.botId)
            .putString("personality", state.personality)
            .putLong("timeLoopMs", clampScanIntervalMs(state.timeLoopMs))
            .putBoolean("overlayEnabled", state.overlayEnabled)
            .putFloat("overlayOpacity", state.overlayOpacity.coerceIn(0.25f, 1.0f))
            .putBoolean("strictFairPlay", state.strictFairPlay)
            .putString("fairPlayContext", state.fairPlayContext)
            .putBoolean("screenVisionConsentAccepted", state.screenVisionConsentAccepted)
            .putFloat("buttonXPercent", state.buttonXPercent)
            .putFloat("buttonYPercent", state.buttonYPercent)
            .putInt("panelWidthDp", state.panelWidthDp.coerceIn(284, 480))
            .putInt("panelHeightDp", state.panelHeightDp.coerceIn(320, 760))
            .putBoolean("floatingLogoEnabled", state.floatingLogoEnabled)
            .putBoolean("floatingLogoTempHidden", state.floatingLogoTempHidden)
            .putBoolean("dualLaunchEnabled", state.dualLaunchEnabled)
            .putLong("responseDelayMs", clampResponseDelayMs(state.responseDelayMs))
            .apply()
    }

    fun saveLastAnalysisJson(json: String) {
        prefs.edit().putString("lastAnalysisJson", json).apply()
    }

    fun loadLastAnalysisJson(): String? = prefs.getString("lastAnalysisJson", null)

    // Preserves botId, whichPlay, responseDelayMs, personality, sessionId, and overlay settings.
    fun setFloatingLogoPrefs(enabled: Boolean, tempHidden: Boolean) {
        prefs.edit()
            .putBoolean("floatingLogoEnabled", enabled)
            .putBoolean("floatingLogoTempHidden", tempHidden)
            .putBoolean("active", enabled)
            .putLong("updatedAtMs", System.currentTimeMillis())
            .apply()
    }

    fun setDualLaunchEnabled(enabled: Boolean) {
        prefs.edit()
            .putBoolean("dualLaunchEnabled", enabled)
            .apply()
    }

    fun saveOrbPercent(xp: Float, yp: Float) {
        prefs.edit()
            .putFloat("buttonXPercent", xp.coerceIn(0f, 1f))
            .putFloat("buttonYPercent", yp.coerceIn(0f, 1f))
            .apply()
    }

    fun savePanelSize(wDp: Int, hDp: Int) {
        prefs.edit()
            .putInt("panelWidthDp", wDp.coerceIn(284, 480))
            .putInt("panelHeightDp", hDp.coerceIn(320, 760))
            .apply()
    }
}
