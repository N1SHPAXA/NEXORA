package com.nexus.brawl

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class BrawlBotInfo(
    val id: String,
    val name: String,
    val elo: Int,
    val style: String
)

data class BrawlSuggestion(
    val uci: String,
    val san: String,
    val from: String,
    val to: String,
    val evaluationText: String
)

class BrawlApiClient {

    fun fetchBots(baseUrl: String): List<BrawlBotInfo> {
        val clean = baseUrl.trim().trimEnd('/')
        if (clean.isEmpty()) return defaultBots()
        return try {
            val conn = (URL("$clean/api/chess/brawl/bots").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3500
                readTimeout = 3500
            }
            val code = conn.responseCode
            if (code !in 200..299) return defaultBots()
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val arr: JSONArray = json.optJSONArray("bots") ?: return defaultBots()
            val out = mutableListOf<BrawlBotInfo>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    BrawlBotInfo(
                        id = o.optString("id", "bot_strategist_1800"),
                        name = o.optString("name", "NEXUS"),
                        elo = o.optInt("rating", o.optInt("elo", 1800)),
                        style = o.optString("tier", o.optString("style", "Adaptive"))
                    )
                )
            }
            if (out.isEmpty()) defaultBots() else out
        } catch (_: Exception) {
            defaultBots()
        }
    }

    fun requestSuggestion(
        baseUrl: String,
        fen: String,
        botId: String,
        sideHint: String
    ): BrawlSuggestion? {
        val clean = baseUrl.trim().trimEnd('/')
        if (clean.isEmpty()) return null
        return try {
            val conn = (URL("$clean/api/chess/brawl/suggest").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 4500
                readTimeout = 5000
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject().apply {
                put("fen", fen)
                put("botId", botId)
                put("side", sideHint)
                put("source", "android-overlay")
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(payload.toString())
                it.flush()
            }
            val code = conn.responseCode
            if (code !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val suggestion = json.optJSONObject("suggestion") ?: json
            val uci = suggestion.optString(
                "bestMoveUci",
                suggestion.optString("uci", "")
            )
            val from = suggestion.optString("from", if (uci.length >= 2) uci.substring(0, 2) else "")
            val to = suggestion.optString("to", if (uci.length >= 4) uci.substring(2, 4) else "")
            if (from.length != 2 || to.length != 2) return null
            BrawlSuggestion(
                uci = uci.ifEmpty { "$from$to" },
                san = suggestion.optString("bestMoveSan", suggestion.optString("san", uci)),
                from = from,
                to = to,
                evaluationText = suggestion.optString(
                    "evalLabel",
                    suggestion.optString("evaluationText", "")
                )
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun defaultBots(): List<BrawlBotInfo> = listOf(
        BrawlBotInfo("bot_tactician_1400", "Tactician", 1400, "Aggressive"),
        BrawlBotInfo("bot_strategist_1800", "Strategist", 1800, "Balanced"),
        BrawlBotInfo("bot_grandmaster_2500", "Grandmaster", 2500, "Master")
    )
}
