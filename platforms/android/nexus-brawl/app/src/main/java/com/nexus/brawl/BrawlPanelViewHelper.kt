package com.nexus.brawl

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import java.util.Locale

/**
 * Full NEXUS BRAWL Glassmorphic Floating Assistant Panel.
 * Shares the exact same engine, 25 bots, Fair-Play rules, and response-delay setting
 * as Main BRAWL inside the NEXUS application.
 */
object BrawlPanelViewHelper {

    data class PanelUiState(
        val state: BrawlState,
        val bots: List<BrawlBotInfo>,
        val activeTab: String, // "brawl" | "settings"
        val expandedDrawer: String, // "none" | "bots"
        val statusBadge: String,
        val statusColor: Int,
        val statusMessage: String,
        val recognitionSource: String,
        val currentFen: String,
        val orientation: Char,
        val turn: Char,
        val confidence: Int,
        val legalMovesCount: Int,
        val fenError: String?,
        val suggestion: BrawlSuggestion?,
        val fairPlay: FairPlayEvaluation,
        val analyzing: Boolean = false,
        val hasMediaProjection: Boolean = false,
        val isUncertain: Boolean = false
    )

    interface Callbacks {
        fun onMinimize()
        fun onDisableService()
        fun onSelectTab(tab: String)
        fun onSelectWhichPlay(wp: WhichPlay)
        fun onScanBoard()
        fun onStopScan()
        fun onWhichPiece()
        fun onAnalyzePosition()
        fun onRunManualFen(fen: String)
        fun onRequestFenFocus(editText: EditText, focused: Boolean)
        fun onToggleDrawer(drawer: String)
        fun onSelectBot(botId: String)
        fun onSelectPersonality(personality: String)
        fun onSelectTimeLoop(ms: Long)
        fun onChangeResponseDelay(ms: Long)
        fun onSelectFairPlayContext(ctx: String)
        fun onToggleOverlayEnabled(enabled: Boolean)
        fun onChangeOverlayOpacity(opacity: Float)
        fun onToggleStrictFairPlay(strict: Boolean)
        fun onToggleServerFallback(enabled: Boolean)
        fun onPanelDrag(action: Int, rawX: Float, rawY: Float): Boolean
        fun onPanelResize(action: Int, rawX: Float, rawY: Float): Boolean
    }

    private val bgDeep = Color.argb(246, 5, 6, 13)
    private val bgCard = Color.argb(232, 12, 14, 28)
    private val bgCardHighlight = Color.argb(240, 20, 14, 44)
    private val bgWarn = Color.argb(225, 48, 28, 8)
    private val colBlue = Color.rgb(56, 189, 248)
    private val colViolet = Color.rgb(168, 85, 247)
    private val colVioletBright = Color.rgb(216, 180, 254)
    private val colEmerald = Color.rgb(52, 211, 153)
    private val colRose = Color.rgb(251, 113, 133)
    private val colAmber = Color.rgb(251, 191, 36)
    private val colMuted = Color.rgb(148, 163, 184)
    private val colText = Color.rgb(248, 250, 252)

    private fun formatDelaySeconds(ms: Long): String =
        String.format(Locale.US, "%.2fs", ms / 1000.0)

    fun buildPanelContent(
        ctx: Context,
        container: FrameLayout,
        ui: PanelUiState,
        cb: Callbacks
    ) {
        container.removeAllViews()
        val dp = ctx.resources.displayMetrics.density

        container.background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = 20 * dp
            setColor(bgDeep)
            setStroke((1.5f * dp).toInt(), Color.argb(175, 139, 92, 246))
        }

        val rootCol = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        // 1. Draggable Glass Header with Official NEXUS Icon
        val header = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding((11 * dp).toInt(), (9 * dp).toInt(), (9 * dp).toInt(), (8 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadii = floatArrayOf(20 * dp, 20 * dp, 20 * dp, 20 * dp, 0f, 0f, 0f, 0f)
                setColor(Color.argb(248, 10, 10, 24))
            }
            setOnTouchListener { _, ev -> cb.onPanelDrag(ev.actionMasked, ev.rawX, ev.rawY) }
        }

        val logo = ImageView(ctx).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams((26 * dp).toInt(), (26 * dp).toInt()).apply {
                rightMargin = (8 * dp).toInt()
            }
        }
        val titleCol = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleCol.addView(TextView(ctx).apply {
            text = "NEXUS BRAWL"
            textSize = 11.5f
            letterSpacing = 0.12f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colText)
            maxLines = 1
        })
        titleCol.addView(TextView(ctx).apply {
            text = ui.statusBadge
            textSize = 9.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(ui.statusColor)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })

        val minBtn = smallHeaderBtn(ctx, dp, "−", Color.argb(185, 22, 28, 48)) { cb.onMinimize() }
        val closeBtn = smallHeaderBtn(ctx, dp, "×", Color.argb(185, 110, 22, 48)) { cb.onDisableService() }
        (closeBtn.layoutParams as LinearLayout.LayoutParams).leftMargin = (5 * dp).toInt()

        header.addView(logo)
        header.addView(titleCol)
        header.addView(minBtn)
        header.addView(closeBtn)
        rootCol.addView(header)

        // Subtle divider line
        rootCol.addView(View(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (1 * dp).toInt().coerceAtLeast(1)
            )
            setBackgroundColor(Color.argb(55, 148, 163, 255))
        })

        // 2. Tab Bar (BRAWL Assistant | Settings)
        val tabRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding((10 * dp).toInt(), (7 * dp).toInt(), (10 * dp).toInt(), (4 * dp).toInt())
        }
        tabRow.addView(tabButton(ctx, dp, "BRAWL Assistant", ui.activeTab != "settings") { cb.onSelectTab("brawl") })
        tabRow.addView(View(ctx).apply { layoutParams = LinearLayout.LayoutParams((6 * dp).toInt(), 1) })
        tabRow.addView(tabButton(ctx, dp, "Settings", ui.activeTab == "settings") { cb.onSelectTab("settings") })
        rootCol.addView(tabRow)

        // 3. Scrollable Body
        val scroll = ScrollView(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        val body = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((10 * dp).toInt(), (4 * dp).toInt(), (10 * dp).toInt(), (24 * dp).toInt())
        }

        if (ui.activeTab == "settings") {
            buildSettingsContent(ctx, dp, body, ui, cb)
        } else {
            buildBrawlMainContent(ctx, dp, body, ui, cb)
        }

        scroll.addView(body)
        rootCol.addView(scroll)
        container.addView(rootCol)

        // 4. Bottom-Right Resize Handle
        val handle = TextView(ctx).apply {
            text = "◢"
            textSize = 11f
            setTextColor(Color.argb(190, 148, 163, 184))
            gravity = Gravity.BOTTOM or Gravity.END
            setPadding((8 * dp).toInt(), (8 * dp).toInt(), (6 * dp).toInt(), (4 * dp).toInt())
            layoutParams = FrameLayout.LayoutParams((30 * dp).toInt(), (30 * dp).toInt()).apply {
                gravity = Gravity.BOTTOM or Gravity.END
            }
            setOnTouchListener { _, ev -> cb.onPanelResize(ev.actionMasked, ev.rawX, ev.rawY) }
        }
        container.addView(handle)
    }

    private fun buildBrawlMainContent(
        ctx: Context,
        dp: Float,
        body: LinearLayout,
        ui: PanelUiState,
        cb: Callbacks
    ) {
        val state = ui.state
        val bot = ui.bots.firstOrNull { it.id == state.botId } ?: ui.bots.first()

        // 1. Primary Control Buttons: SCAN BOARD + WHICH PIECE?
        val primaryRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (7 * dp).toInt() }
        }
        val scanLabel = if (state.scanning) "STOP SCAN" else "SCAN BOARD"
        primaryRow.addView(Button(ctx).apply {
            text = scanLabel
            isAllCaps = false
            textSize = 11.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(if (state.scanning) Color.rgb(185, 28, 68) else Color.rgb(18, 42, 74))
                setStroke((1.2f * dp).toInt(), if (state.scanning) colRose else colBlue)
            }
            layoutParams = LinearLayout.LayoutParams(0, (42 * dp).toInt(), 1f)
            setOnClickListener {
                if (state.scanning) cb.onStopScan() else cb.onScanBoard()
            }
        })
        primaryRow.addView(Button(ctx).apply {
            text = "WHICH PIECE?"
            isAllCaps = false
            textSize = 11.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(Color.rgb(109, 40, 217))
                setStroke((1.2f * dp).toInt(), colVioletBright)
            }
            layoutParams = LinearLayout.LayoutParams(0, (42 * dp).toInt(), 1.15f).apply {
                leftMargin = (7 * dp).toInt()
            }
            setOnClickListener { cb.onWhichPiece() }
        })
        body.addView(primaryRow)

        // 2. SWITCH BOT + ANALYZE POSITION Row
        val secondaryRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
        }
        secondaryRow.addView(Button(ctx).apply {
            text = "SWITCH BOT: ${bot.name} (${if (bot.isInfinit) "∞" else bot.elo}) ▾"
            isAllCaps = false
            textSize = 10.5f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding((9 * dp).toInt(), 0, (9 * dp).toInt(), 0)
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.rgb(18, 15, 38))
                setStroke((1 * dp).toInt(), colViolet)
            }
            layoutParams = LinearLayout.LayoutParams(0, (36 * dp).toInt(), 1.45f)
            setOnClickListener {
                cb.onToggleDrawer(if (ui.expandedDrawer == "bots") "none" else "bots")
            }
        })
        secondaryRow.addView(Button(ctx).apply {
            text = "ANALYZE"
            isAllCaps = false
            textSize = 10.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colText)
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.rgb(15, 23, 42))
                setStroke((1 * dp).toInt(), Color.argb(135, 148, 163, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, (36 * dp).toInt(), 0.72f).apply {
                leftMargin = (6 * dp).toInt()
            }
            setOnClickListener { cb.onAnalyzePosition() }
        })
        body.addView(secondaryRow)

        // Expandable 25 Official Bots List right inside BRAWL tab
        if (ui.expandedDrawer == "bots") {
            val botsCard = cardBox(ctx, dp, bgCardHighlight, Color.argb(160, 168, 85, 247))
            botsCard.addView(TextView(ctx).apply {
                text = "OFFICIAL NEXUS BOTS (${ui.bots.size})"
                textSize = 9.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(colVioletBright)
                setPadding(0, 0, 0, (5 * dp).toInt())
            })
            ui.bots.forEach { b ->
                val sel = b.id == state.botId
                botsCard.addView(Button(ctx).apply {
                    text = "${b.name} · ${b.formattedElo()} · ${b.style}"
                    isAllCaps = false
                    textSize = 10.5f
                    gravity = Gravity.CENTER_VERTICAL or Gravity.START
                    setPadding((9 * dp).toInt(), (3 * dp).toInt(), (9 * dp).toInt(), (3 * dp).toInt())
                    setTextColor(if (sel) Color.WHITE else Color.rgb(203, 213, 225))
                    background = GradientDrawable().apply {
                        cornerRadius = 8 * dp
                        setColor(if (sel) Color.argb(190, 109, 40, 217) else Color.argb(145, 9, 11, 22))
                        setStroke((1 * dp).toInt(), if (sel) colBlue else Color.argb(40, 255, 255, 255))
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        (33 * dp).toInt()
                    ).apply { bottomMargin = (4 * dp).toInt() }
                    setOnClickListener { cb.onSelectBot(b.id) }
                })
            }
            body.addView(botsCard)
        }

        // 3. RESPONSE TIME — Move Delay Control Slider (0.25s to 3.00s, step 0.25s, default 1.00s)
        val delayCard = cardBox(ctx, dp, bgCard)
        val delayHeader = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        delayHeader.addView(TextView(ctx).apply {
            text = "RESPONSE TIME (DELAY)"
            textSize = 9.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        })
        val delayValueLabel = TextView(ctx).apply {
            text = formatDelaySeconds(state.responseDelayMs)
            textSize = 12f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(colBlue)
        }
        delayHeader.addView(delayValueLabel)
        delayCard.addView(delayHeader)

        val currentStep = ((state.responseDelayMs / 250L).toInt() - 1).coerceIn(0, 11)
        delayCard.addView(SeekBar(ctx).apply {
            max = 11 // 12 discrete stops: 0.25s .. 3.00s step 0.25s
            progress = currentStep
            setPadding(0, (4 * dp).toInt(), 0, (2 * dp).toInt())
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, p: Int, fromUser: Boolean) {
                    val ms = (p + 1) * 250L
                    delayValueLabel.text = formatDelaySeconds(ms)
                    if (fromUser) {
                        cb.onChangeResponseDelay(ms)
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        })
        val delayTicks = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        listOf("0.25s", "1.00s", "2.00s", "3.00s").forEachIndexed { idx, lbl ->
            delayTicks.addView(TextView(ctx).apply {
                text = lbl
                textSize = 9f
                setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
                setTextColor(colMuted)
                gravity = when (idx) {
                    0 -> Gravity.START
                    3 -> Gravity.END
                    else -> Gravity.CENTER
                }
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
        }
        delayCard.addView(delayTicks)
        body.addView(delayCard)

        // 4. Analyzing Spinner (non-blocking)
        if (ui.analyzing) {
            val loadingCard = cardBox(ctx, dp, bgCardHighlight, Color.argb(145, 56, 189, 248))
            val row = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            row.addView(ProgressBar(ctx).apply {
                isIndeterminate = true
                layoutParams = LinearLayout.LayoutParams((20 * dp).toInt(), (20 * dp).toInt()).apply {
                    rightMargin = (10 * dp).toInt()
                }
            })
            val textCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
            textCol.addView(TextView(ctx).apply {
                text = "Analyzing with ${bot.name}..."
                textSize = 11.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            textCol.addView(TextView(ctx).apply {
                text = "Delay target: ${formatDelaySeconds(state.responseDelayMs)} · Full engine accuracy"
                textSize = 9.5f
                setTextColor(colBlue)
            })
            row.addView(textCol)
            loadingCard.addView(row)
            body.addView(loadingCard)
        }

        // 5. Fair-Play Lock or Uncertainty Notice
        if (ui.fairPlay.locked) {
            val warnCard = cardBox(ctx, dp, bgWarn, Color.argb(175, 251, 191, 36))
            warnCard.addView(TextView(ctx).apply {
                text = "FAIR-PLAY LOCK ACTIVE"
                textSize = 11f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.rgb(253, 230, 138))
            })
            warnCard.addView(TextView(ctx).apply {
                text = ui.fairPlay.reason ?: "Paused during live competitive play."
                textSize = 10.5f
                setTextColor(Color.rgb(254, 243, 199))
                setPadding(0, (3 * dp).toInt(), 0, 0)
            })
            body.addView(warnCard)
        } else if (ui.isUncertain && ui.currentFen.isNotEmpty()) {
            val uncCard = cardBox(ctx, dp, bgWarn, Color.argb(150, 251, 191, 36))
            uncCard.addView(TextView(ctx).apply {
                text = "Confirm Detected Position (${ui.confidence}% confidence)"
                textSize = 10.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(colAmber)
            })
            uncCard.addView(TextView(ctx).apply {
                text = "Detection is uncertain — check the board preview below or edit the FEN before trusting the move."
                textSize = 10f
                setTextColor(Color.rgb(254, 243, 199))
                setPadding(0, (2 * dp).toInt(), 0, 0)
            })
            body.addView(uncCard)
        }

        // 6. WHICH PIECE? Hero Recommendation Card
        val s = ui.suggestion
        if (!ui.fairPlay.locked && s != null) {
            val hero = cardBox(ctx, dp, bgCardHighlight, Color.argb(180, 168, 85, 247))

            val topRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val symbolText = s.pieceSymbol.ifEmpty { "♟" }
            val nameText = s.pieceName.ifEmpty { "Move" }
            topRow.addView(TextView(ctx).apply {
                text = symbolText
                textSize = 24f
                setTextColor(Color.WHITE)
                setPadding(0, 0, (8 * dp).toInt(), 0)
            })
            val moveCol = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            moveCol.addView(TextView(ctx).apply {
                text = "$nameText · ${s.san}"
                textSize = 15f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            moveCol.addView(TextView(ctx).apply {
                text = "${s.from.uppercase(Locale.US)} → ${s.to.uppercase(Locale.US)}"
                textSize = 12f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(colVioletBright)
            })
            topRow.addView(moveCol)

            topRow.addView(TextView(ctx).apply {
                text = s.evaluationText.ifEmpty { "0.00" }
                textSize = 12f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(colBlue)
                setPadding((8 * dp).toInt(), (4 * dp).toInt(), (8 * dp).toInt(), (4 * dp).toInt())
                background = GradientDrawable().apply {
                    cornerRadius = 8 * dp
                    setColor(Color.argb(110, 14, 116, 144))
                    setStroke((1 * dp).toInt(), Color.argb(145, 56, 189, 248))
                }
            })
            hero.addView(topRow)

            // Move category & bot attribution line
            val catRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, (6 * dp).toInt(), 0, (4 * dp).toInt())
            }
            val catColor = when (s.moveCategory) {
                "Attacking" -> colRose
                "Defensive" -> colEmerald
                "Tactical" -> colAmber
                else -> colBlue
            }
            catRow.addView(TextView(ctx).apply {
                text = s.moveCategory.uppercase(Locale.US)
                textSize = 9f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(catColor)
                setPadding((7 * dp).toInt(), (2 * dp).toInt(), (7 * dp).toInt(), (2 * dp).toInt())
                background = GradientDrawable().apply {
                    cornerRadius = 6 * dp
                    setColor(Color.argb(50, Color.red(catColor), Color.green(catColor), Color.blue(catColor)))
                    setStroke((1 * dp).toInt(), Color.argb(140, Color.red(catColor), Color.green(catColor), Color.blue(catColor)))
                }
            })
            catRow.addView(TextView(ctx).apply {
                text = "  ${bot.name} (${bot.formattedElo()}) · d${s.depth}"
                textSize = 9.5f
                setTextColor(colMuted)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
            hero.addView(catRow)

            val explain = s.consequence.ifEmpty { s.explanation }
            if (explain.isNotEmpty()) {
                hero.addView(TextView(ctx).apply {
                    text = explain
                    textSize = 11f
                    setTextColor(Color.rgb(226, 232, 240))
                })
            }

            if (s.topMoves.isNotEmpty()) {
                val candRow = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(0, (7 * dp).toInt(), 0, 0)
                }
                s.topMoves.take(3).forEachIndexed { idx, m ->
                    val chip = LinearLayout(ctx).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding((6 * dp).toInt(), (4 * dp).toInt(), (6 * dp).toInt(), (4 * dp).toInt())
                        background = GradientDrawable().apply {
                            cornerRadius = 8 * dp
                            setColor(if (idx == 0) Color.argb(120, 88, 28, 135) else Color.argb(180, 9, 10, 22))
                            setStroke((1 * dp).toInt(), if (idx == 0) colViolet else Color.argb(50, 148, 163, 255))
                        }
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                            if (idx > 0) leftMargin = (5 * dp).toInt()
                        }
                    }
                    chip.addView(TextView(ctx).apply {
                        text = "${m.san} ${m.evalLabel}"
                        textSize = 10f
                        setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                        maxLines = 1
                    })
                    chip.addView(TextView(ctx).apply {
                        text = m.pvSan.take(3).joinToString(" ").ifEmpty { "${m.from}→${m.to}" }
                        textSize = 8.5f
                        setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
                        setTextColor(colMuted)
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    })
                    candRow.addView(chip)
                }
                hero.addView(candRow)
            }
            body.addView(hero)
        } else if (!ui.analyzing && !ui.fairPlay.locked) {
            val statusCard = cardBox(ctx, dp, bgCard)
            statusCard.addView(TextView(ctx).apply {
                text = ui.statusMessage
                textSize = 11f
                setTextColor(Color.rgb(203, 213, 225))
            })
            body.addView(statusCard)
        }

        // 7. Visual Detected Board Preview with Highlighted Move
        if (ui.currentFen.isNotEmpty()) {
            val boardCard = cardBox(ctx, dp, bgCard)
            val boardHdr = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, 0, 0, (6 * dp).toInt())
            }
            boardHdr.addView(TextView(ctx).apply {
                text = "${ui.recognitionSource} · ${if (ui.orientation == 'b') "Black POV" else "White POV"} · ${if (ui.turn == 'b') "Black" else "White"} to move"
                textSize = 9.5f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(colBlue)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            boardCard.addView(boardHdr)

            val miniWrap = FrameLayout(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            }
            val mini = BrawlBoardMiniView(ctx).apply {
                setBoardState(ui.currentFen, ui.orientation, s?.from, s?.to)
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER_HORIZONTAL
                )
            }
            miniWrap.addView(mini)
            boardCard.addView(miniWrap)
            body.addView(boardCard)
        }

        // 8. Side Selector (AUTO / WHITE / BLACK)
        val wpRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding((3 * dp).toInt(), (3 * dp).toInt(), (3 * dp).toInt(), (3 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.argb(230, 8, 9, 20))
                setStroke((1 * dp).toInt(), Color.argb(45, 255, 255, 255))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
        }
        listOf(
            WhichPlay.AUTO_SIDE to "AUTO SIDE",
            WhichPlay.WHICH_WHITE to "WHITE",
            WhichPlay.WHICH_BLACK to "BLACK"
        ).forEach { (wp, label) ->
            val sel = state.whichPlay == wp
            wpRow.addView(Button(ctx).apply {
                text = label
                isAllCaps = false
                textSize = 10.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(if (sel) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 8 * dp
                    setColor(if (sel) Color.argb(205, 109, 40, 217) else Color.TRANSPARENT)
                }
                layoutParams = LinearLayout.LayoutParams(0, (32 * dp).toInt(), 1f)
                setOnClickListener { cb.onSelectWhichPlay(wp) }
            })
        }
        body.addView(wpRow)

        // 9. Manual FEN Entry / Correction Box
        val fenCard = cardBox(ctx, dp, bgCard)
        val fenHdr = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        fenHdr.addView(TextView(ctx).apply {
            text = "POSITION FEN"
            textSize = 9.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        })
        if (ui.currentFen.isNotEmpty()) {
            fenHdr.addView(Button(ctx).apply {
                text = "Copy"
                isAllCaps = false
                textSize = 10f
                setTextColor(colBlue)
                setPadding((8 * dp).toInt(), 0, (8 * dp).toInt(), 0)
                background = GradientDrawable().apply {
                    cornerRadius = 6 * dp
                    setColor(Color.argb(120, 15, 23, 42))
                }
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (25 * dp).toInt())
                setOnClickListener {
                    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("NEXUS BRAWL FEN", ui.currentFen))
                }
            })
        }
        fenCard.addView(fenHdr)

        val fenRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (5 * dp).toInt(), 0, 0)
        }
        val fenEdit = EditText(ctx).apply {
            setText(ui.currentFen)
            hint = "Paste or correct FEN..."
            setHintTextColor(Color.GRAY)
            setTextColor(Color.WHITE)
            textSize = 10f
            typeface = Typeface.MONOSPACE
            isSingleLine = true
            setPadding((8 * dp).toInt(), (6 * dp).toInt(), (8 * dp).toInt(), (6 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(Color.rgb(5, 6, 14))
                setStroke((1 * dp).toInt(), Color.argb(90, 148, 163, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, (36 * dp).toInt(), 1f)
            setOnFocusChangeListener { v, hasFocus ->
                cb.onRequestFenFocus(v as EditText, hasFocus)
            }
            setOnTouchListener { v, ev ->
                if (ev.action == MotionEvent.ACTION_UP) {
                    cb.onRequestFenFocus(v as EditText, true)
                }
                false
            }
        }
        fenRow.addView(fenEdit)
        fenRow.addView(Button(ctx).apply {
            text = "Run"
            isAllCaps = false
            textSize = 11f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(Color.rgb(30, 41, 59))
                setStroke((1 * dp).toInt(), colBlue)
            }
            layoutParams = LinearLayout.LayoutParams((52 * dp).toInt(), (36 * dp).toInt()).apply {
                leftMargin = (6 * dp).toInt()
            }
            setOnClickListener {
                cb.onRequestFenFocus(fenEdit, false)
                cb.onRunManualFen(fenEdit.text.toString())
            }
        })
        fenCard.addView(fenRow)

        if (!ui.fenError.isNullOrEmpty()) {
            fenCard.addView(TextView(ctx).apply {
                text = ui.fenError
                textSize = 10f
                setTextColor(colRose)
                setPadding(0, (4 * dp).toInt(), 0, 0)
            })
        }
        body.addView(fenCard)
    }

    private fun buildSettingsContent(
        ctx: Context,
        dp: Float,
        body: LinearLayout,
        ui: PanelUiState,
        cb: Callbacks
    ) {
        val state = ui.state

        // Fair-Play Context Selector
        val fpCard = cardBox(ctx, dp, bgCard)
        fpCard.addView(TextView(ctx).apply {
            text = "FAIR-PLAY CONTEXT"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
            setPadding(0, 0, 0, (6 * dp).toInt())
        })
        val fpRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        listOf(
            "analysis" to "Analysis",
            "puzzles" to "Puzzles",
            "bot_game" to "Bot",
            "pvp_live" to "Lock PvP"
        ).forEachIndexed { idx, (key, label) ->
            val selected = state.fairPlayContext == key
            fpRow.addView(Button(ctx).apply {
                text = label
                isAllCaps = false
                textSize = 9.5f
                setPadding((4 * dp).toInt(), 0, (4 * dp).toInt(), 0)
                setTextColor(if (selected) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 7 * dp
                    setColor(
                        when {
                            selected && key == "pvp_live" -> Color.argb(215, 180, 83, 9)
                            selected -> Color.argb(210, 91, 33, 182)
                            else -> Color.argb(140, 15, 23, 42)
                        }
                    )
                    setStroke((1 * dp).toInt(), if (selected) colViolet else Color.argb(60, 148, 163, 255))
                }
                layoutParams = LinearLayout.LayoutParams(0, (31 * dp).toInt(), 1f).apply {
                    if (idx > 0) leftMargin = (4 * dp).toInt()
                }
                setOnClickListener { cb.onSelectFairPlayContext(key) }
            })
        }
        fpCard.addView(fpRow)
        body.addView(fpCard)

        // Personality & Auto-Scan Interval
        val tuningCard = cardBox(ctx, dp, bgCard)
        tuningCard.addView(TextView(ctx).apply {
            text = "BOT PERSONALITY"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
        })
        val pGrid = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (5 * dp).toInt(), 0, (10 * dp).toInt())
        }
        listOf(
            "balanced" to "Balanced",
            "aggressive" to "Aggro",
            "tactical" to "Tactic",
            "positional" to "Pos",
            "defensive" to "Solid"
        ).forEachIndexed { idx, (pid, lbl) ->
            val sel = state.personality == pid
            pGrid.addView(Button(ctx).apply {
                text = lbl
                isAllCaps = false
                textSize = 9.5f
                setPadding(2, 0, 2, 0)
                setTextColor(if (sel) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 7 * dp
                    setColor(if (sel) Color.argb(185, 37, 99, 235) else Color.argb(140, 15, 23, 42))
                }
                layoutParams = LinearLayout.LayoutParams(0, (30 * dp).toInt(), 1f).apply {
                    if (idx > 0) leftMargin = (4 * dp).toInt()
                }
                setOnClickListener { cb.onSelectPersonality(pid) }
            })
        }
        tuningCard.addView(pGrid)

        tuningCard.addView(TextView(ctx).apply {
            text = "AUTO-SCAN LOOP (${formatDelaySeconds(state.timeLoopMs)})"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
        })
        val tRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (5 * dp).toInt(), 0, 0)
        }
        listOf(500L, 1000L, 1500L, 2500L, 4000L).forEachIndexed { idx, ms ->
            val sel = state.timeLoopMs == ms
            tRow.addView(Button(ctx).apply {
                text = String.format(Locale.US, "%.1fs", ms / 1000f)
                isAllCaps = false
                textSize = 10f
                setTextColor(if (sel) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 7 * dp
                    setColor(if (sel) Color.argb(185, 109, 40, 217) else Color.argb(140, 15, 23, 42))
                }
                layoutParams = LinearLayout.LayoutParams(0, (30 * dp).toInt(), 1f).apply {
                    if (idx > 0) leftMargin = (4 * dp).toInt()
                }
                setOnClickListener { cb.onSelectTimeLoop(ms) }
            })
        }
        tuningCard.addView(tRow)
        body.addView(tuningCard)

        // Visual Overlay & Fair-Play Settings
        val visCard = cardBox(ctx, dp, bgCard)
        visCard.addView(TextView(ctx).apply {
            text = "OVERLAY OPACITY (${(state.overlayOpacity * 100).toInt()}%)"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
        })
        visCard.addView(SeekBar(ctx).apply {
            max = 75
            progress = ((state.overlayOpacity - 0.25f) * 100).toInt().coerceIn(0, 75)
            setPadding(0, (4 * dp).toInt(), 0, (6 * dp).toInt())
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, p: Int, fromUser: Boolean) {
                    if (fromUser) cb.onChangeOverlayOpacity(0.25f + p / 100f)
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        })
        visCard.addView(CheckBox(ctx).apply {
            text = "Show 3-Layer Move Arrow Overlay on Screen"
            isChecked = state.overlayEnabled
            setTextColor(colText)
            textSize = 11f
            setOnCheckedChangeListener { _, checked -> cb.onToggleOverlayEnabled(checked) }
        })
        visCard.addView(CheckBox(ctx).apply {
            text = "Strict Fair-Play Mode"
            isChecked = state.strictFairPlay
            setTextColor(colText)
            textSize = 11f
            setOnCheckedChangeListener { _, checked -> cb.onToggleStrictFairPlay(checked) }
        })
        visCard.addView(CheckBox(ctx).apply {
            text = "Remote NEXUS Server Fallback"
            isChecked = state.serverFallbackEnabled
            setTextColor(colMuted)
            textSize = 10.5f
            setOnCheckedChangeListener { _, checked -> cb.onToggleServerFallback(checked) }
        })
        body.addView(visCard)
    }

    private fun cardBox(
        ctx: Context,
        dp: Float,
        bgColor: Int,
        strokeColor: Int = Color.argb(65, 148, 163, 255)
    ): LinearLayout {
        return LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((10 * dp).toInt(), (9 * dp).toInt(), (10 * dp).toInt(), (9 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), strokeColor)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (8 * dp).toInt()
            }
        }
    }

    private fun smallHeaderBtn(ctx: Context, dp: Float, label: String, bg: Int, onClick: () -> Unit): Button {
        return Button(ctx).apply {
            text = label
            textSize = 13f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 0)
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(bg)
                setStroke((1 * dp).toInt(), Color.argb(65, 255, 255, 255))
            }
            layoutParams = LinearLayout.LayoutParams((28 * dp).toInt(), (28 * dp).toInt())
            setOnClickListener { onClick() }
        }
    }

    private fun tabButton(ctx: Context, dp: Float, label: String, active: Boolean, onClick: () -> Unit): Button {
        return Button(ctx).apply {
            text = label
            isAllCaps = false
            textSize = 11f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(if (active) Color.WHITE else colMuted)
            background = GradientDrawable().apply {
                cornerRadius = 9 * dp
                setColor(if (active) Color.argb(185, 76, 29, 149) else Color.argb(140, 15, 23, 42))
                setStroke((1 * dp).toInt(), if (active) colViolet else Color.argb(45, 255, 255, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, (32 * dp).toInt(), 1f)
            setOnClickListener { onClick() }
        }
    }
}
