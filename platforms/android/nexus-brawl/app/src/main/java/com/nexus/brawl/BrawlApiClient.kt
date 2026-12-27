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
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$clean/api/chess/brawl/bots").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 3000
                setRequestProperty("Accept", "application/json")
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                runCatching { conn.errorStream?.close() }
                return BrawlChessCore.DEFAULT_BOTS
            }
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
        } finally {
            conn?.disconnect()
        }
    }

    fun requestSuggestion(
        baseUrl: String,
        fen: String,
        botId: String,
        personality: String,
        sideHint: String,
        movetimeMs: Long = 1000L,
        brawlActive: Boolean = false,
        boardContext: String = "analysis"
    ): BrawlSuggestion? {
        if (!brawlActive || boardContext.equals("pvp_live", ignoreCase = true)) return null
        val clean = baseUrl.trim().trimEnd('/')
        if (!clean.startsWith("https://")) return null
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$clean/api/chess/brawl/suggest").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 3500
                readTimeout = 4500
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
            }
            val payload = JSONObject().apply {
                put("fen", fen)
                put("botId", botId)
                put("personality", personality)
                put("side", sideHint)
                put("movetimeMs", movetimeMs.coerceIn(250L, 15000L))
                put("source", "android-overlay")
                put("brawlActive", true)
                put("boardContext", boardContext)
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(payload.toString())
                it.flush()
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                runCatching { conn.errorStream?.close() }
                return null
            }
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val s = json.optJSONObject("suggestion") ?: json
            val uci = s.optString("bestMoveUci", s.optString("uci", ""))
            val from = s.optString("fromSquare", s.optString("from", if (uci.length >= 2) uci.substring(0, 2) else ""))
            val to = s.optString("toSquare", s.optString("to", if (uci.length >= 4) uci.substring(2, 4) else ""))
            if (from.length != 2 || to.length != 2) return null

            val pvList = mutableListOf<String>()
            val pvArr = s.optJSONArray("pvSan")
            if (pvArr != null) {
                for (i in 0 until pvArr.length()) pvList.add(pvArr.optString(i))
            }

            val topMovesList = mutableListOf<CandidateMove>()
            val topArr = s.optJSONArray("topMoves")
            if (topArr != null) {
                for (i in 0 until topArr.length()) {
                    val m = topArr.optJSONObject(i) ?: continue
                    val mUci = m.optString("uci", m.optString("bestMoveUci", ""))
                    val mFrom = m.optString("fromSquare", m.optString("from", if (mUci.length >= 2) mUci.substring(0, 2) else ""))
                    val mTo = m.optString("toSquare", m.optString("to", if (mUci.length >= 4) mUci.substring(2, 4) else ""))
                    if (mFrom.length != 2 || mTo.length != 2) continue
                    val mPv = mutableListOf<String>()
                    val mPvArr = m.optJSONArray("pvSan")
                    if (mPvArr != null) {
                        for (j in 0 until mPvArr.length()) mPv.add(mPvArr.optString(j))
                    }
                    topMovesList.add(
                        CandidateMove(
                            uci = mUci.ifEmpty { "$mFrom$mTo" },
                            san = m.optString("san", m.optString("bestMoveSan", mUci)),
                            from = mFrom,
                            to = mTo,
                            evalLabel = m.optString("evalLabel", ""),
                            pvSan = mPv
                        )
                    )
                }
            }

            val wdlTriple = s.optJSONArray("wdl")?.let { arr ->
                if (arr.length() >= 3) Triple(arr.optInt(0), arr.optInt(1), arr.optInt(2)) else null
            } ?: s.optJSONObject("wdl")?.let { obj ->
                Triple(obj.optInt("win"), obj.optInt("draw"), obj.optInt("loss"))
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
                pvSan = pvList,
                topMoves = topMovesList,
                wdl = wdlTriple,
                legalMovesCount = s.optInt("legalMovesCount", 0)
            )
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
