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
    val style: String,
    val tier: String = "Advanced",
    val isInfinit: Boolean = false
) {
    fun formattedElo(): String = if (isInfinit || id == "bot_infinit") "UNRATED · ∞" else "$elo ELO"
}

data class CandidateMove(
    val uci: String,
    val san: String,
    val from: String,
    val to: String,
    val evalLabel: String,
    val pvSan: List<String> = emptyList()
)

data class BrawlSuggestion(
    val uci: String,
    val san: String,
    val from: String,
    val to: String,
    val evaluationText: String,
    val depth: Int = 1,
    val computeMs: Int = 0,
    val engineSource: String = "local",
    val explanation: String = "",
    val pvSan: List<String> = emptyList(),
    val topMoves: List<CandidateMove> = emptyList(),
    val wdl: Triple<Int, Int, Int>? = null,
    val legalMovesCount: Int = 0,
    val pieceName: String = "",
    val pieceSymbol: String = "",
    val moveCategory: String = "Strategic",
    val consequence: String = ""
)

class BrawlApiClient {

    fun fetchBots(baseUrl: String): List<BrawlBotInfo> {
        val clean = baseUrl.trim().trimEnd('/')
        if (!clean.startsWith("https://")) return BrawlChessCore.DEFAULT_BOTS
        return try {
            val conn = (URL("$clean/api/chess/brawl/bots").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 3000
            }
            val code = conn.responseCode
            if (code !in 200..299) return BrawlChessCore.DEFAULT_BOTS
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val arr: JSONArray = json.optJSONArray("bots") ?: return BrawlChessCore.DEFAULT_BOTS
            val out = mutableListOf<BrawlBotInfo>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    BrawlBotInfo(
                        id = o.optString("id", "bot_strategist_1800"),
                        name = o.optString("name", "NEXORA"),
                        elo = o.optInt("rating", o.optInt("elo", 1800)),
                        style = o.optString("style", "Solid"),
                        tier = o.optString("tier", "Advanced"),
                        isInfinit = o.optBoolean("isInfinit", false)
                    )
                )
            }
            if (out.isEmpty()) BrawlChessCore.DEFAULT_BOTS else out
        } catch (_: Exception) {
            BrawlChessCore.DEFAULT_BOTS
        }
    }

    fun requestSuggestion(
        baseUrl: String,
        fen: String,
        botId: String,
        personality: String,
        sideHint: String,
        movetimeMs: Long = 1000L
    ): BrawlSuggestion? {
        val clean = baseUrl.trim().trimEnd('/')
        if (!clean.startsWith("https://")) return null
        return try {
            val conn = (URL("$clean/api/chess/brawl/suggest").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 3500
                readTimeout = 4500
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject().apply {
                put("fen", fen)
                put("botId", botId)
                put("personality", personality)
                put("side", sideHint)
                put("movetimeMs", movetimeMs.coerceIn(250L, 15000L))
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
            val s = json.optJSONObject("suggestion") ?: json
            val uci = s.optString("bestMoveUci", s.optString("uci", ""))
            val from = s.optString("from", if (uci.length >= 2) uci.substring(0, 2) else "")
            val to = s.optString("to", if (uci.length >= 4) uci.substring(2, 4) else "")
            if (from.length != 2 || to.length != 2) return null

            val pvList = mutableListOf<String>()
            val pvArr = s.optJSONArray("pvSan")
            if (pvArr != null) {
                for (i in 0 until pvArr.length()) pvList.add(pvArr.optString(i))
            }

            BrawlSuggestion(
                uci = uci.ifEmpty { "$from$to" },
                san = s.optString("bestMoveSan", s.optString("san", uci)),
                from = from,
                to = to,
                evaluationText = s.optString("evalLabel", s.optString("evaluationText", "0.00")),
                depth = s.optInt("depth", 1),
                computeMs = s.optInt("computeMs", 0),
                engineSource = "nexus-server",
                explanation = s.optString("explanation", ""),
                pvSan = pvList
            )
        } catch (_: Exception) {
            null
        }
    }
}
