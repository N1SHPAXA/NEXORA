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
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView

/**
 * Modular builder for the touch-friendly, resizable Android Glassmorphism BRAWL Control Panel.
 */
object BrawlPanelViewHelper {

    data class PanelUiState(
        val state: BrawlState,
        val bots: List<BrawlBotInfo>,
        val activeTab: String, // "analysis" | "settings"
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
        val fairPlay: FairPlayEvaluation
    )

    interface Callbacks {
        fun onMinimize()
        fun onDisableService()
        fun onSelectTab(tab: String)
        fun onSelectWhichPlay(wp: WhichPlay)
        fun onToggleScan()
        fun onAnalyzeOnce()
        fun onRunManualFen(fen: String)
        fun onRequestFenFocus(editText: EditText, focused: Boolean)
        fun onToggleDrawer(drawer: String)
        fun onSelectBot(botId: String)
        fun onSelectPersonality(personality: String)
        fun onSelectTimeLoop(ms: Long)
        fun onSelectFairPlayContext(ctx: String)
        fun onToggleOverlayEnabled(enabled: Boolean)
        fun onChangeOverlayOpacity(opacity: Float)
        fun onToggleStrictFairPlay(strict: Boolean)
        fun onToggleServerFallback(enabled: Boolean)
        fun onPanelDrag(action: Int, rawX: Float, rawY: Float): Boolean
        fun onPanelResize(action: Int, rawX: Float, rawY: Float): Boolean
    }

    private val bgDeep = Color.argb(242, 6, 7, 16)
    private val bgCard = Color.argb(225, 14, 15, 32)
    private val bgCardHighlight = Color.argb(235, 22, 16, 46)
    private val bgWarn = Color.argb(215, 45, 24, 8)
    private val colBlue = Color.rgb(56, 189, 248)
    private val colViolet = Color.rgb(168, 85, 247)
    private val colVioletBright = Color.rgb(216, 180, 254)
    private val colMuted = Color.rgb(148, 163, 184)
    private val colText = Color.rgb(248, 250, 252)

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
            cornerRadius = 18 * dp
            setColor(bgDeep)
            setStroke((1.5f * dp).toInt(), Color.argb(150, 148, 163, 255))
        }

        val rootCol = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        // 1. Draggable Header Bar
        val header = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (10 * dp).toInt(), (9 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadii = floatArrayOf(18 * dp, 18 * dp, 18 * dp, 18 * dp, 0f, 0f, 0f, 0f)
                setColor(Color.argb(245, 11, 10, 24))
            }
            setOnTouchListener { _, ev -> cb.onPanelDrag(ev.actionMasked, ev.rawX, ev.rawY) }
        }

        val dot = View(ctx).apply {
            layoutParams = LinearLayout.LayoutParams((8 * dp).toInt(), (8 * dp).toInt()).apply {
                rightMargin = (7 * dp).toInt()
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(colBlue)
            }
        }
        val titleView = TextView(ctx).apply {
            text = "BRAWL"
            textSize = 12f
            letterSpacing = 0.14f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colText)
            setPadding(0, 0, (8 * dp).toInt(), 0)
        }
        val statusPill = TextView(ctx).apply {
            text = ui.statusBadge
            textSize = 9.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(ui.statusColor)
            setPadding((7 * dp).toInt(), (3 * dp).toInt(), (7 * dp).toInt(), (3 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 99 * dp
                setColor(Color.argb(120, 20, 28, 50))
                setStroke((1 * dp).toInt(), Color.argb(140, 148, 163, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }

        val minBtn = smallHeaderBtn(ctx, dp, "—", Color.argb(180, 22, 28, 48)) { cb.onMinimize() }
        val closeBtn = smallHeaderBtn(ctx, dp, "×", Color.argb(180, 120, 24, 52)) { cb.onDisableService() }
        (closeBtn.layoutParams as LinearLayout.LayoutParams).leftMargin = (5 * dp).toInt()

        header.addView(dot)
        header.addView(titleView)
        header.addView(statusPill)
        header.addView(minBtn)
        header.addView(closeBtn)
        rootCol.addView(header)

        // 2. Tab Bar
        val tabRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding((10 * dp).toInt(), (6 * dp).toInt(), (10 * dp).toInt(), (4 * dp).toInt())
        }
        tabRow.addView(tabButton(ctx, dp, "Analysis", ui.activeTab == "analysis") { cb.onSelectTab("analysis") })
        val spacer = View(ctx).apply { layoutParams = LinearLayout.LayoutParams((6 * dp).toInt(), 1) }
        tabRow.addView(spacer)
        tabRow.addView(tabButton(ctx, dp, "Engine & Settings", ui.activeTab == "settings") { cb.onSelectTab("settings") })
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
            setPadding((10 * dp).toInt(), (4 * dp).toInt(), (10 * dp).toInt(), (20 * dp).toInt())
        }

        if (ui.activeTab == "analysis") {
            buildAnalysisContent(ctx, dp, body, ui, cb)
        } else {
            buildSettingsContent(ctx, dp, body, ui, cb)
        }

        scroll.addView(body)
        rootCol.addView(scroll)
        container.addView(rootCol)

        // 4. Bottom-Right Corner Resize Handle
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

    private fun buildAnalysisContent(
        ctx: Context,
        dp: Float,
        body: LinearLayout,
        ui: PanelUiState,
        cb: Callbacks
    ) {
        val state = ui.state
        val bot = ui.bots.firstOrNull { it.id == state.botId } ?: ui.bots.first()

        // Recognition & Fair-Play Card
        val infoCard = cardBox(ctx, dp, bgCard)
        val metaTop = TextView(ctx).apply {
            text = "${ui.recognitionSource} · ${if (ui.orientation == 'b') "Black POV" else "White POV"} · ${if (ui.turn == 'b') "Black" else "White"} to move"
            textSize = 10.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(colBlue)
        }
        infoCard.addView(metaTop)
        val statsLine = TextView(ctx).apply {
            text = buildString {
                append("Context: ${ui.fairPlay.contextLabel}")
                if (ui.legalMovesCount > 0) append(" · ${ui.legalMovesCount} legal")
                if (ui.confidence > 0) append(" · ${ui.confidence}% conf")
            }
            textSize = 10.5f
            setTextColor(colMuted)
            setPadding(0, (3 * dp).toInt(), 0, (6 * dp).toInt())
        }
        infoCard.addView(statsLine)

        // Fair-Play Context Quick Pills
        val fpRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val fpContexts = listOf(
            "analysis" to "Analysis",
            "puzzles" to "Puzzles",
            "bot_game" to "Bot",
            "pvp_live" to "Lock PvP"
        )
        fpContexts.forEachIndexed { idx, (key, label) ->
            val selected = state.fairPlayContext == key
            val b = Button(ctx).apply {
                text = label
                isAllCaps = false
                textSize = 9.5f
                minHeight = (28 * dp).toInt()
                minimumHeight = (28 * dp).toInt()
                setPadding((4 * dp).toInt(), 0, (4 * dp).toInt(), 0)
                setTextColor(if (selected) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 7 * dp
                    setColor(
                        when {
                            selected && key == "pvp_live" -> Color.argb(210, 180, 83, 9)
                            selected -> Color.argb(210, 91, 33, 182)
                            else -> Color.argb(140, 15, 23, 42)
                        }
                    )
                    setStroke((1 * dp).toInt(), if (selected) colViolet else Color.argb(60, 148, 163, 255))
                }
                layoutParams = LinearLayout.LayoutParams(0, (30 * dp).toInt(), 1f).apply {
                    if (idx > 0) leftMargin = (4 * dp).toInt()
                }
                setOnClickListener { cb.onSelectFairPlayContext(key) }
            }
            fpRow.addView(b)
        }
        infoCard.addView(fpRow)
        body.addView(infoCard)

        // Hero Evaluation Card
        val s = ui.suggestion
        if (ui.fairPlay.locked) {
            val warnCard = cardBox(ctx, dp, bgWarn, Color.argb(170, 251, 191, 36))
            warnCard.addView(TextView(ctx).apply {
                text = "FAIR-PLAY LOCK ACTIVE"
                textSize = 11.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.rgb(253, 230, 138))
            })
            warnCard.addView(TextView(ctx).apply {
                text = ui.fairPlay.reason ?: "Paused during competitive live play."
                textSize = 11f
                setTextColor(Color.rgb(254, 243, 199))
                setPadding(0, (4 * dp).toInt(), 0, 0)
            })
            body.addView(warnCard)
        } else if (s != null) {
            val hero = cardBox(ctx, dp, bgCardHighlight, Color.argb(165, 168, 85, 247))
            val topRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            topRow.addView(TextView(ctx).apply {
                text = "${s.san}  "
                textSize = 20f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            topRow.addView(TextView(ctx).apply {
                text = "${s.from} → ${s.to}"
                textSize = 12f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(colVioletBright)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            topRow.addView(TextView(ctx).apply {
                text = s.evaluationText.ifEmpty { "0.00" }
                textSize = 12.5f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(colBlue)
                setPadding((8 * dp).toInt(), (3 * dp).toInt(), (8 * dp).toInt(), (3 * dp).toInt())
                background = GradientDrawable().apply {
                    cornerRadius = 8 * dp
                    setColor(Color.argb(95, 14, 116, 144))
                    setStroke((1 * dp).toInt(), Color.argb(135, 56, 189, 248))
                }
            })
            hero.addView(topRow)

            hero.addView(TextView(ctx).apply {
                text = "${bot.name} (${bot.formattedElo()}) · d${s.depth} · ${s.computeMs}ms · ${s.engineSource}"
                textSize = 10f
                setTextColor(colMuted)
                setPadding(0, (5 * dp).toInt(), 0, (4 * dp).toInt())
            })

            if (s.explanation.isNotEmpty()) {
                hero.addView(TextView(ctx).apply {
                    text = s.explanation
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
                            setColor(if (idx == 0) Color.argb(110, 88, 28, 135) else Color.argb(180, 9, 10, 22))
                            setStroke((1 * dp).toInt(), if (idx == 0) colViolet else Color.argb(50, 148, 163, 255))
                        }
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                            if (idx > 0) leftMargin = (5 * dp).toInt()
                        }
                    }
                    chip.addView(TextView(ctx).apply {
                        text = "${m.san} ${m.evalLabel}"
                        textSize = 10.5f
                        setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                        maxLines = 1
                    })
                    chip.addView(TextView(ctx).apply {
                        text = m.pvSan.take(3).joinToString(" ").ifEmpty { "${m.from}→${m.to}" }
                        textSize = 9f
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
        } else {
            val statusCard = cardBox(ctx, dp, bgCard)
            statusCard.addView(TextView(ctx).apply {
                text = ui.statusMessage
                textSize = 11.5f
                setTextColor(Color.rgb(203, 213, 225))
            })
            body.addView(statusCard)
        }

        // WHICH PLAY? Segmented Row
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
            WhichPlay.AUTO_SIDE to "AUTO",
            WhichPlay.WHICH_WHITE to "WHITE",
            WhichPlay.WHICH_BLACK to "BLACK"
        ).forEach { (wp, label) ->
            val sel = state.whichPlay == wp
            wpRow.addView(Button(ctx).apply {
                text = label
                isAllCaps = false
                textSize = 11f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(if (sel) Color.WHITE else colMuted)
                background = GradientDrawable().apply {
                    cornerRadius = 8 * dp
                    setColor(if (sel) Color.argb(200, 109, 40, 217) else Color.TRANSPARENT)
                }
                layoutParams = LinearLayout.LayoutParams(0, (34 * dp).toInt(), 1f)
                setOnClickListener { cb.onSelectWhichPlay(wp) }
            })
        }
        body.addView(wpRow)

        // Primary SCAN / STOP + Analyze Once Row
        val actRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
        }
        actRow.addView(Button(ctx).apply {
            text = if (state.scanning) "STOP SCAN" else "SCAN SCREEN"
            isAllCaps = false
            textSize = 11.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(if (state.scanning) Color.rgb(190, 18, 60) else Color.rgb(109, 40, 217))
                setStroke((1 * dp).toInt(), if (state.scanning) Color.rgb(251, 113, 133) else colBlue)
            }
            layoutParams = LinearLayout.LayoutParams(0, (42 * dp).toInt(), 1.3f)
            setOnClickListener { cb.onToggleScan() }
        })
        actRow.addView(Button(ctx).apply {
            text = "Analyze Once"
            isAllCaps = false
            textSize = 11f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colText)
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(Color.rgb(15, 23, 42))
                setStroke((1 * dp).toInt(), Color.argb(120, 148, 163, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, (42 * dp).toInt(), 1f).apply {
                leftMargin = (7 * dp).toInt()
            }
            setOnClickListener { cb.onAnalyzeOnce() }
        })
        body.addView(actRow)

        // Manual FEN Bar
        val fenCard = cardBox(ctx, dp, bgCard)
        val fenHdr = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        fenHdr.addView(TextView(ctx).apply {
            text = "POSITION FEN"
            textSize = 10f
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
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (26 * dp).toInt())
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
            hint = "Paste FEN to analyze..."
            setHintTextColor(Color.GRAY)
            setTextColor(Color.WHITE)
            textSize = 10.5f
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
            layoutParams = LinearLayout.LayoutParams((54 * dp).toInt(), (36 * dp).toInt()).apply {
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
                textSize = 10.5f
                setTextColor(Color.rgb(253, 164, 175))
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
        val bot = ui.bots.firstOrNull { it.id == state.botId } ?: ui.bots.first()

        // Bot Selector Card (25 Official Bots)
        val botCard = cardBox(ctx, dp, bgCard)
        botCard.addView(TextView(ctx).apply {
            text = "BOT PROFILE (${ui.bots.size} AVAILABLE)"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
        })
        botCard.addView(Button(ctx).apply {
            text = "${bot.name} (${bot.formattedElo()})  ▾"
            isAllCaps = false
            textSize = 11.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setPadding((10 * dp).toInt(), 0, (10 * dp).toInt(), 0)
            background = GradientDrawable().apply {
                cornerRadius = 9 * dp
                setColor(Color.rgb(18, 14, 38))
                setStroke((1 * dp).toInt(), colViolet)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (38 * dp).toInt()
            ).apply { topMargin = (6 * dp).toInt() }
            setOnClickListener {
                cb.onToggleDrawer(if (ui.expandedDrawer == "bots") "none" else "bots")
            }
        })

        if (ui.expandedDrawer == "bots") {
            val listCol = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(0, (6 * dp).toInt(), 0, 0)
            }
            ui.bots.forEach { b ->
                val sel = b.id == state.botId
                listCol.addView(Button(ctx).apply {
                    text = "${b.name}  ·  ${b.formattedElo()}  ·  ${b.style}"
                    isAllCaps = false
                    textSize = 10.5f
                    gravity = Gravity.CENTER_VERTICAL or Gravity.START
                    setPadding((9 * dp).toInt(), (4 * dp).toInt(), (9 * dp).toInt(), (4 * dp).toInt())
                    setTextColor(if (sel) Color.WHITE else Color.rgb(203, 213, 225))
                    background = GradientDrawable().apply {
                        cornerRadius = 8 * dp
                        setColor(if (sel) Color.argb(175, 109, 40, 217) else Color.argb(140, 10, 12, 24))
                        setStroke((1 * dp).toInt(), if (sel) colBlue else Color.argb(40, 255, 255, 255))
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        (34 * dp).toInt()
                    ).apply { bottomMargin = (4 * dp).toInt() }
                    setOnClickListener { cb.onSelectBot(b.id) }
                })
            }
            botCard.addView(listCol)
        }
        body.addView(botCard)

        // Personality & Time Loop
        val tuningCard = cardBox(ctx, dp, bgCard)
        tuningCard.addView(TextView(ctx).apply {
            text = "PERSONALITY"
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(colMuted)
        })
        val pGrid = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (5 * dp).toInt(), 0, (8 * dp).toInt())
        }
        listOf("balanced" to "Balanced", "aggressive" to "Aggro", "tactical" to "Tactic", "positional" to "Pos", "defensive" to "Solid").forEachIndexed { idx, (pid, lbl) ->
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
            text = "TIME LOOP (${String.format("%.1fs", state.timeLoopMs / 1000f)})"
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
                text = String.format("%.1fs", ms / 1000f)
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
            text = "Show 3-Layer Move Arrow Overlay"
            isChecked = state.overlayEnabled
            setTextColor(colText)
            textSize = 11.5f
            setOnCheckedChangeListener { _, checked -> cb.onToggleOverlayEnabled(checked) }
        })
        visCard.addView(CheckBox(ctx).apply {
            text = "Strict Fair-Play Mode"
            isChecked = state.strictFairPlay
            setTextColor(colText)
            textSize = 11.5f
            setOnCheckedChangeListener { _, checked -> cb.onToggleStrictFairPlay(checked) }
        })
        visCard.addView(CheckBox(ctx).apply {
            text = "Use Remote NEXUS Server Fallback (${state.serverUrl})"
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
            textSize = 12f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 0)
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(bg)
                setStroke((1 * dp).toInt(), Color.argb(60, 255, 255, 255))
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
                setColor(if (active) Color.argb(175, 55, 48, 163) else Color.argb(140, 15, 23, 42))
                setStroke((1 * dp).toInt(), if (active) colViolet else Color.argb(40, 255, 255, 255))
            }
            layoutParams = LinearLayout.LayoutParams(0, (32 * dp).toInt(), 1f)
            setOnClickListener { onClick() }
        }
    }
}
