package com.nexus.brawl

data class FairPlayEvaluation(
    val allowed: Boolean,
    val locked: Boolean,
    val needsConsent: Boolean,
    val contextLabel: String,
    val reason: String?
)

/**
 * Enforces explicit Android Screen Vision consent and competitive Fair-Play context restrictions.
 */
object BrawlFairPlayGuard {

    private val ALLOWED_CONTEXTS = setOf("analysis", "puzzles", "study", "bot_game")

    fun contextDisplayName(ctx: String): String = when (ctx) {
        "analysis" -> "Analysis Board"
        "puzzles" -> "Puzzles / Tactics"
        "study" -> "Opening Study"
        "bot_game" -> "Bot / Practice"
        "pvp_live" -> "Live PvP (Paused)"
        else -> "Analysis Board"
    }

    fun evaluate(state: BrawlState, hasMediaProjection: Boolean, isManualFen: Boolean = false): FairPlayEvaluation {
        if (state.fairPlayContext == "pvp_live") {
            return FairPlayEvaluation(
                allowed = false,
                locked = true,
                needsConsent = false,
                contextLabel = contextDisplayName(state.fairPlayContext),
                reason = "Live PvP Fair-Play Lock active. Analysis paused for competitive play."
            )
        }

        if (state.strictFairPlay && !ALLOWED_CONTEXTS.contains(state.fairPlayContext)) {
            return FairPlayEvaluation(
                allowed = false,
                locked = true,
                needsConsent = false,
                contextLabel = contextDisplayName(state.fairPlayContext),
                reason = "Strict Fair-Play Mode restricts analysis to Analysis, Puzzles, Study, and Bot Games."
            )
        }

        if (!isManualFen && (!state.screenVisionConsentAccepted || !hasMediaProjection)) {
            return FairPlayEvaluation(
                allowed = false,
                locked = false,
                needsConsent = true,
                contextLabel = contextDisplayName(state.fairPlayContext),
                reason = "Grant Screen Capture permission and accept Fair-Play policy to scan external apps."
            )
        }

        return FairPlayEvaluation(
            allowed = true,
            locked = false,
            needsConsent = false,
            contextLabel = contextDisplayName(state.fairPlayContext),
            reason = null
        )
    }
}
