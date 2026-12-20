package com.nexus.brawl

import android.content.Context
import android.content.SharedPreferences

enum class WhichPlay {
    WHICH_WHITE,
    WHICH_BLACK,
    AUTO_SIDE
}

data class BrawlState(
    val serverUrl: String = BrawlPrefs.DEFAULT_SERVER_URL,
    val serverFallbackEnabled: Boolean = false,
    val active: Boolean = false,
    val scanning: Boolean = false,
    val whichPlay: WhichPlay = WhichPlay.AUTO_SIDE,
    val botId: String = "bot_strategist_1800",
    val personality: String = "balanced",
    val timeLoopMs: Long = 1000L,
    val overlayEnabled: Boolean = true,
    val overlayOpacity: Float = 0.92f,
    val strictFairPlay: Boolean = false,
    val fairPlayContext: String = "analysis", // analysis | puzzles | study | bot_game | pvp_live
    val screenVisionConsentAccepted: Boolean = false,
    val buttonXPercent: Float = -1f,
    val buttonYPercent: Float = -1f,
    val panelWidthDp: Int = 316,
    val panelHeightDp: Int = 460,
    val floatingLogoEnabled: Boolean = false,
    val floatingLogoTempHidden: Boolean = false,
    val dualLaunchEnabled: Boolean = true,
    val responseDelayMs: Long = 1000L
)

class BrawlPrefs(context: Context) {
    companion object {
        const val DEFAULT_SERVER_URL = "https://ais-pre-b3vhk4spsnmyljhdjzs6f7-847575034983.asia-east1.run.app"
        private const val LEGACY_SERVER_URL = "https://ais-pre-w5j5bcq4eeiqppttw2g3jo-847575034983.asia-east1.run.app"
        val RESPONSE_DELAY_OPTIONS_MS = longArrayOf(250L, 500L, 1000L, 1500L, 2000L, 3000L)

        fun snapResponseDelayMs(rawMs: Long): Long {
            var best = 1000L
            var bestDiff = Long.MAX_VALUE
            for (opt in RESPONSE_DELAY_OPTIONS_MS) {
                val diff = kotlin.math.abs(opt - rawMs)
                if (diff < bestDiff) {
                    bestDiff = diff
                    best = opt
                }
            }
            return best
        }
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

    fun load(): BrawlState {
        val sideName = prefs.getString("whichPlay", WhichPlay.AUTO_SIDE.name) ?: WhichPlay.AUTO_SIDE.name
        val side = runCatching { WhichPlay.valueOf(sideName) }.getOrDefault(WhichPlay.AUTO_SIDE)
        val storedUrl = prefs.getString("serverUrl", DEFAULT_SERVER_URL)?.trim()?.trimEnd('/')
        val resolvedUrl = when {
            storedUrl.isNullOrBlank() -> DEFAULT_SERVER_URL
            storedUrl.equals(LEGACY_SERVER_URL, ignoreCase = true) -> {
                prefs.edit().putString("serverUrl", DEFAULT_SERVER_URL).apply()
                DEFAULT_SERVER_URL
            }
            isAllowedServerUrl(storedUrl) -> storedUrl
            else -> DEFAULT_SERVER_URL
        }
        return BrawlState(
            serverUrl = resolvedUrl,
            serverFallbackEnabled = prefs.getBoolean("serverFallbackEnabled", false),
            active = prefs.getBoolean("active", false),
            scanning = prefs.getBoolean("scanning", false),
            whichPlay = side,
            botId = prefs.getString("botId", "bot_strategist_1800") ?: "bot_strategist_1800",
            personality = prefs.getString("personality", "balanced") ?: "balanced",
            timeLoopMs = prefs.getLong("timeLoopMs", 1000L).coerceIn(250L, 5000L),
            overlayEnabled = prefs.getBoolean("overlayEnabled", true),
            overlayOpacity = prefs.getFloat("overlayOpacity", 0.92f).coerceIn(0.25f, 1.0f),
            strictFairPlay = prefs.getBoolean("strictFairPlay", false),
            fairPlayContext = prefs.getString("fairPlayContext", "analysis") ?: "analysis",
            screenVisionConsentAccepted = prefs.getBoolean("screenVisionConsentAccepted", false),
            buttonXPercent = prefs.getFloat("buttonXPercent", -1f),
            buttonYPercent = prefs.getFloat("buttonYPercent", -1f),
            panelWidthDp = prefs.getInt("panelWidthDp", 324).coerceIn(284, 480),
            panelHeightDp = prefs.getInt("panelHeightDp", 520).coerceIn(360, 740),
            floatingLogoEnabled = prefs.getBoolean("floatingLogoEnabled", false),
            floatingLogoTempHidden = prefs.getBoolean("floatingLogoTempHidden", false),
            dualLaunchEnabled = prefs.getBoolean("dualLaunchEnabled", true),
            responseDelayMs = snapResponseDelayMs(prefs.getLong("responseDelayMs", 1000L))
        )
    }

    fun save(state: BrawlState) {
        prefs.edit()
            .putString("serverUrl", state.serverUrl.trim().trimEnd('/'))
            .putBoolean("serverFallbackEnabled", state.serverFallbackEnabled)
            .putBoolean("active", state.active)
            .putBoolean("scanning", state.scanning)
            .putString("whichPlay", state.whichPlay.name)
            .putString("botId", state.botId)
            .putString("personality", state.personality)
            .putLong("timeLoopMs", state.timeLoopMs.coerceIn(250L, 5000L))
            .putBoolean("overlayEnabled", state.overlayEnabled)
            .putFloat("overlayOpacity", state.overlayOpacity.coerceIn(0.25f, 1.0f))
            .putBoolean("strictFairPlay", state.strictFairPlay)
            .putString("fairPlayContext", state.fairPlayContext)
            .putBoolean("screenVisionConsentAccepted", state.screenVisionConsentAccepted)
            .putFloat("buttonXPercent", state.buttonXPercent)
            .putFloat("buttonYPercent", state.buttonYPercent)
            .putInt("panelWidthDp", state.panelWidthDp.coerceIn(284, 480))
            .putInt("panelHeightDp", state.panelHeightDp.coerceIn(360, 740))
            .putBoolean("floatingLogoEnabled", state.floatingLogoEnabled)
            .putBoolean("floatingLogoTempHidden", state.floatingLogoTempHidden)
            .putBoolean("dualLaunchEnabled", state.dualLaunchEnabled)
            .putLong("responseDelayMs", snapResponseDelayMs(state.responseDelayMs))
            .apply()
    }

    fun saveLastAnalysisJson(json: String) {
        prefs.edit().putString("lastAnalysisJson", json).apply()
    }

    fun loadLastAnalysisJson(): String? = prefs.getString("lastAnalysisJson", null)

    fun setFloatingLogoPrefs(enabled: Boolean, tempHidden: Boolean) {
        prefs.edit()
            .putBoolean("floatingLogoEnabled", enabled)
            .putBoolean("floatingLogoTempHidden", tempHidden)
            .putBoolean("active", enabled)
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
            .putInt("panelHeightDp", hDp.coerceIn(360, 740))
            .apply()
    }
}
