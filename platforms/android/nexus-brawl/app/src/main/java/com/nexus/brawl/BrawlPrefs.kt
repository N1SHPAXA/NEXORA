package com.nexus.brawl

import android.content.Context
import android.content.SharedPreferences

enum class WhichPlay {
    WHICH_WHITE,
    WHICH_BLACK,
    AUTO_SIDE
}

data class BrawlState(
    val serverUrl: String = "http://10.0.2.2:3000",
    val active: Boolean = false,
    val scanning: Boolean = false,
    val whichPlay: WhichPlay = WhichPlay.AUTO_SIDE,
    val botId: String = "nexus-balanced",
    val timeLoopMs: Long = 1000L,
    val buttonX: Int = -1,
    val buttonY: Int = -1
)

class BrawlPrefs(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("nexus_brawl_prefs", Context.MODE_PRIVATE)

    fun load(): BrawlState {
        val sideName = prefs.getString("whichPlay", WhichPlay.AUTO_SIDE.name) ?: WhichPlay.AUTO_SIDE.name
        val side = runCatching { WhichPlay.valueOf(sideName) }.getOrDefault(WhichPlay.AUTO_SIDE)
        return BrawlState(
            serverUrl = prefs.getString("serverUrl", "http://10.0.2.2:3000") ?: "http://10.0.2.2:3000",
            active = prefs.getBoolean("active", false),
            scanning = prefs.getBoolean("scanning", false),
            whichPlay = side,
            botId = prefs.getString("botId", "nexus-balanced") ?: "nexus-balanced",
            timeLoopMs = prefs.getLong("timeLoopMs", 1000L).coerceIn(400L, 4000L),
            buttonX = prefs.getInt("buttonX", -1),
            buttonY = prefs.getInt("buttonY", -1)
        )
    }

    fun save(state: BrawlState) {
        prefs.edit()
            .putString("serverUrl", state.serverUrl.trim().trimEnd('/'))
            .putBoolean("active", state.active)
            .putBoolean("scanning", state.scanning)
            .putString("whichPlay", state.whichPlay.name)
            .putString("botId", state.botId)
            .putLong("timeLoopMs", state.timeLoopMs.coerceIn(400L, 4000L))
            .putInt("buttonX", state.buttonX)
            .putInt("buttonY", state.buttonY)
            .apply()
    }

    fun savePosition(x: Int, y: Int) {
        prefs.edit()
            .putInt("buttonX", x)
            .putInt("buttonY", y)
            .apply()
    }
}
