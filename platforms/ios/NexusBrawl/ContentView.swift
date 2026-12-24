import SwiftUI
import WebKit
import ReplayKit

struct ContentView: View {
    @EnvironmentObject private var pipCoordinator: PiPMoveCoordinator
    @AppStorage("nexusServerUrl") private var serverUrl = "http://localhost:3000"
    @AppStorage("activeSiteUrl") private var activeSiteUrl = "https://www.chess.com/analysis"
    @State private var selectedTab = 0

    var body: some View {
        NavigationStack {
            TabView(selection: $selectedTab) {
                BrawlWebArenaView(siteUrlString: activeSiteUrl, serverUrl: serverUrl)
                    .tabItem {
                        Label("Chess Browser", systemImage: "crown.fill")
                    }
                    .tag(0)

                BrawlCompanionSettingsView(
                    serverUrl: $serverUrl,
                    activeSiteUrl: $activeSiteUrl,
                    pipCoordinator: pipCoordinator
                )
                .tabItem {
                    Label("iOS Integration", systemImage: "iphone.radiowaves.left.and.right")
                }
                .tag(1)
            }
            .tint(Color(red: 0.66, green: 0.33, blue: 0.97))
        }
    }
}

private struct BrawlCompanionSettingsView: View {
    @Binding var serverUrl: String
    @Binding var activeSiteUrl: String
    @ObservedObject var pipCoordinator: PiPMoveCoordinator

    @State private var screenConsent = UserDefaults(suiteName: "group.com.nexus.brawl")?.bool(forKey: "brawlScreenConsentGranted") ?? false
    @State private var fairPlayStrict = UserDefaults(suiteName: "group.com.nexus.brawl")?.object(forKey: "brawlFairPlayStrict") as? Bool ?? true
    @State private var contextMode = UserDefaults(suiteName: "group.com.nexus.brawl")?.string(forKey: "brawlContext") ?? "analysis"
    @State private var preferredTurn = UserDefaults(suiteName: "group.com.nexus.brawl")?.string(forKey: "brawlPreferredTurn") ?? "auto"
    @State private var selectedBotId = UserDefaults(suiteName: "group.com.nexus.brawl")?.string(forKey: "brawlSelectedBotId") ?? "bot_strategist_1800"

    private let bots = BrawlChessCore.loadBots()

    private func syncAppGroup() {
        guard let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") else { return }
        defaults.set(screenConsent, forKey: "brawlScreenConsentGranted")
        defaults.set(fairPlayStrict, forKey: "brawlFairPlayStrict")
        defaults.set(contextMode, forKey: "brawlContext")
        defaults.set(preferredTurn, forKey: "brawlPreferredTurn")
        defaults.set(selectedBotId, forKey: "brawlSelectedBotId")
        defaults.set(serverUrl, forKey: "nexusServerUrl")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("NEXORA BRAWL · iOS & iPadOS")
                            .font(.title3.bold())
                            .foregroundColor(.white)
                        Text("Compliant Cross-App & Safari Chess Engine")
                            .font(.caption)
                            .foregroundColor(Color(red: 0.22, green: 0.74, blue: 0.97))
                    }
                    Spacer()
                }

                // Live PiP Host Layer & Readout Preview
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("LIVE PiP MOVE READOUT")
                            .font(.caption.bold())
                            .foregroundColor(Color(red: 0.85, green: 0.71, blue: 1.0))
                        Spacer()
                        Text(pipCoordinator.latestResolutionText.isEmpty ? "Standby" : pipCoordinator.latestResolutionText)
                            .font(.caption2.monospaced())
                            .foregroundColor(Color(white: 0.6))
                    }

                    PiPSampleDisplayRepresentable(coordinator: pipCoordinator)
                        .frame(height: 112)
                        .background(Color.black)
                        .cornerRadius(12)
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .stroke(Color(red: 0.58, green: 0.25, blue: 0.96).opacity(0.6), lineWidth: 1)
                        )

                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(pipCoordinator.latestMoveText)
                                .font(.headline.bold())
                                .foregroundColor(.white)
                            Text(pipCoordinator.latestStatusText)
                                .font(.caption2)
                                .foregroundColor(Color(white: 0.68))
                        }
                        Spacer()
                        Text(pipCoordinator.latestEvalText)
                            .font(.subheadline.monospaced().bold())
                            .foregroundColor(Color(red: 0.22, green: 0.74, blue: 0.97))
                    }
                }
                .padding(14)
                .background(Color(red: 0.06, green: 0.04, blue: 0.12))
                .cornerRadius(14)

                // Fair-Play Consent & Controls
                VStack(alignment: .leading, spacing: 10) {
                    Text("FAIR-PLAY & SCREEN VISION CONSENT")
                        .font(.caption.bold())
                        .foregroundColor(Color(red: 0.85, green: 0.71, blue: 1.0))

                    Toggle(isOn: $screenConsent) {
                        Text("Authorize ReplayKit screen capture for analysis/puzzles/bots")
                            .font(.caption)
                            .foregroundColor(.white)
                    }
                    .tint(Color(red: 0.49, green: 0.13, blue: 0.81))
                    .onChange(of: screenConsent) { _ in syncAppGroup() }

                    Toggle(isOn: $fairPlayStrict) {
                        Text("Strict Fair-Play PvP Pause (blocks live rated hints)")
                            .font(.caption)
                            .foregroundColor(.white)
                    }
                    .tint(Color(red: 0.22, green: 0.74, blue: 0.97))
                    .onChange(of: fairPlayStrict) { _ in syncAppGroup() }

                    Picker("Board Context", selection: $contextMode) {
                        Text("Analysis").tag("analysis")
                        Text("Puzzles").tag("puzzles")
                        Text("Vs Computer").tag("bot_game")
                        Text("Live PvP (Lock)").tag("pvp_live")
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: contextMode) { _ in syncAppGroup() }
                }
                .padding(14)
                .background(Color(red: 0.08, green: 0.05, blue: 0.14))
                .cornerRadius(14)

                // ReplayKit + PiP + 25 Bot Config
                VStack(alignment: .leading, spacing: 10) {
                    Text("REPLAYKIT BROADCAST + PiP + ENGINE")
                        .font(.caption.bold())
                        .foregroundColor(Color(red: 0.85, green: 0.71, blue: 1.0))

                    Text("Apple iOS blocks third-party overlays over native apps. Start ReplayKit Broadcast alongside Picture-in-Picture to inspect any board outside Safari, or enable Safari Extensions for interactive arrows on Chess.com & Lichess.")
                        .font(.caption2)
                        .foregroundColor(Color(white: 0.72))

                    Picker("Which Side", selection: $preferredTurn) {
                        Text("Auto POV").tag("auto")
                        Text("White").tag("w")
                        Text("Black").tag("b")
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: preferredTurn) { _ in syncAppGroup() }

                    HStack {
                        Text("Engine Profile")
                            .font(.caption.bold())
                            .foregroundColor(Color(white: 0.8))
                        Spacer()
                        Picker("Bot Profile", selection: $selectedBotId) {
                            ForEach(bots) { bot in
                                Text("\(bot.name) (\(bot.ratingDisplay))").tag(bot.id)
                            }
                        }
                        .onChange(of: selectedBotId) { _ in syncAppGroup() }
                    }

                    HStack(spacing: 12) {
                        ReplayKitBroadcastButton(serverUrl: serverUrl)
                            .frame(width: 48, height: 48)
                        Button(pipCoordinator.isActive ? "Stop PiP Window" : "Start PiP Window") {
                            syncAppGroup()
                            pipCoordinator.togglePiP()
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.49, green: 0.13, blue: 0.81))
                    }
                }
                .padding(14)
                .background(Color(red: 0.08, green: 0.05, blue: 0.14))
                .cornerRadius(14)

                // Server + Built-in Browser URLs
                VStack(alignment: .leading, spacing: 8) {
                    Text("NEXORA Engine Server URL (Optional — works offline)")
                        .font(.caption.bold())
                        .foregroundColor(Color(white: 0.7))
                    TextField("http://localhost:3000", text: $serverUrl)
                        .textFieldStyle(.roundedBorder)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onChange(of: serverUrl) { _ in syncAppGroup() }

                    Text("Built-in Chess Browser URL")
                        .font(.caption.bold())
                        .foregroundColor(Color(white: 0.7))
                        .padding(.top, 6)
                    TextField("https://www.chess.com/analysis", text: $activeSiteUrl)
                        .textFieldStyle(.roundedBorder)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                }
                .padding(14)
                .background(Color(red: 0.06, green: 0.04, blue: 0.11))
                .cornerRadius(14)
            }
            .padding(18)
        }
        .background(Color(red: 0.03, green: 0.02, blue: 0.06).ignoresSafeArea())
        .onAppear {
            syncAppGroup()
            pipCoordinator.refreshFromAppGroup()
        }
    }
}

private struct ReplayKitBroadcastButton: UIViewRepresentable {
    let serverUrl: String

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 48, height: 48))
        picker.preferredExtension = "com.nexus.brawl.BroadcastUpload"
        picker.showsMicrophoneButton = false
        UserDefaults(suiteName: "group.com.nexus.brawl")?.set(serverUrl, forKey: "nexusServerUrl")
        return picker
    }

    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {
        UserDefaults(suiteName: "group.com.nexus.brawl")?.set(serverUrl, forKey: "nexusServerUrl")
    }
}

private final class BrawlLocalScriptBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nexusBrawlLocal",
              let body = message.body as? [String: Any],
              let reqId = body["requestId"] as? String,
              let fen = body["fen"] as? String else { return }
        let botId = (body["botId"] as? String) ?? "bot_strategist_1800"
        let movetimeMs = (body["movetimeMs"] as? Int) ?? 600

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let analysis = BrawlChessCore.evaluateLocally(fen: fen, botId: botId, movetimeMs: movetimeMs)
            var payload: [String: Any] = ["valid": analysis != nil, "requestId": reqId]
            if let analysis {
                payload["fen"] = analysis.fen
                payload["bestMoveUci"] = analysis.bestMoveUci
                payload["bestMoveSan"] = analysis.bestMoveSan
                payload["evalLabel"] = analysis.evalLabel
                payload["depth"] = analysis.depth
                payload["engineSource"] = analysis.engineSource
            }
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self?.webView?.evaluateJavaScript("window.__nexusBrawlOnLocalResult && window.__nexusBrawlOnLocalResult(\(json));")
            }
        }
    }
}

private struct BrawlWebArenaView: UIViewRepresentable {
    let siteUrlString: String
    let serverUrl: String

    func makeCoordinator() -> BrawlLocalScriptBridge {
        BrawlLocalScriptBridge()
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true

        config.userContentController.add(context.coordinator, name: "nexusBrawlLocal")

        // Inject bundled sharedCore.js + fairPlayGuard.js if present in bundle
        for resource in [("sharedCore", "js"), ("fairPlayGuard", "js")] {
            if let url = Bundle.main.url(forResource: resource.0, withExtension: resource.1, subdirectory: "SafariWebExtension")
                ?? Bundle.main.url(forResource: resource.0, withExtension: resource.1),
               let code = try? String(contentsOf: url, encoding: .utf8) {
                config.userContentController.addUserScript(
                    WKUserScript(source: code, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
                )
            }
        }

        let injectedScript = WKUserScript(
            source: Self.buildBrawlInjectionJS(serverUrl: serverUrl),
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(injectedScript)

        let webView = WKWebView(frame: .zero, configuration: config)
        context.coordinator.webView = webView
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.03, green: 0.02, blue: 0.06, alpha: 1)
        if let url = URL(string: siteUrlString) {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.webView = uiView
    }

    private static func buildBrawlInjectionJS(serverUrl: String) -> String {
        let safeUrl = serverUrl.replacingOccurrences(of: "\"", with: "")
        let botsJson = (try? String(data: JSONEncoder().encode(BrawlChessCore.loadBots()), encoding: .utf8)) ?? "[]"
        return """
        (function() {
          if (window.__NEXUS_IOS_BRAWL__) return;
          window.__NEXUS_IOS_BRAWL__ = true;
          const SERVER = "\(safeUrl)";
          const BOTS = \(botsJson);
          const STORAGE_KEY = "nexus_ios_brawl_state_v2";
          const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { return {}; } })();
          const state = {
            open: false,
            scanning: false,
            whichPlay: saved.whichPlay || "auto",
            botId: saved.botId || "bot_strategist_1800",
            timeLoopMs: Number(saved.timeLoopMs) || 1000,
            pos: saved.pos || { x: Math.max(12, window.innerWidth - 74), y: Math.max(80, window.innerHeight - 170) },
            lastSuggestion: null,
            lastSig: null,
            timer: null,
            pending: {}
          };
          const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ whichPlay: state.whichPlay, botId: state.botId, timeLoopMs: state.timeLoopMs, pos: state.pos })); } catch {} };

          window.__nexusBrawlOnLocalResult = function(res) {
            if (!res || !res.requestId) return;
            const cb = state.pending[res.requestId];
            if (cb) { delete state.pending[res.requestId]; cb(res); }
          };

          function evaluateOffline(fen, botId, movetimeMs) {
            return new Promise((resolve) => {
              const reqId = "req_" + Math.random().toString(36).slice(2);
              state.pending[reqId] = resolve;
              try {
                window.webkit.messageHandlers.nexusBrawlLocal.postMessage({ requestId: reqId, fen: fen, botId: botId, movetimeMs: movetimeMs });
              } catch (_e) {
                delete state.pending[reqId];
                resolve(null);
              }
            });
          }

          function detectOrientation(el) {
            if (el.classList.contains("flipped") || el.hasAttribute("flipped") || el.getAttribute("data-orientation") === "b" || el.closest(".orientation-black")) return "b";
            return "w";
          }

          function scrapeBoard() {
            const cc = document.querySelector("wc-chess-board, chess-board, #board-layout-chessboard .board");
            const cg = document.querySelector("cg-board");
            const df = document.querySelector("[data-fen], [fen]");
            const el = cc || cg || df;
            if (!el) return null;
            const rect = el.getBoundingClientRect();
            if (rect.width < 120 || rect.height < 120) return null;
            const ori = detectOrientation(el);
            const turn = state.whichPlay === "auto" ? ori : state.whichPlay;

            const rawAttr = el.getAttribute("fen") || el.getAttribute("data-fen");
            if (rawAttr && rawAttr.split(" ").length >= 4) {
              const p = rawAttr.trim().split(/\\s+/);
              p[1] = turn;
              return { el, rect, ori, fen: p.join(" ") };
            }

            if (cc) {
              const root = cc.shadowRoot || cc;
              const nodes = root.querySelectorAll(".piece, [data-piece]");
              if (nodes.length < 2) return null;
              const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
              const sqW = rect.width / 8, sqH = rect.height / 8;
              let matched = 0;
              nodes.forEach((n) => {
                const cls = n.className || "", dp = n.getAttribute("data-piece") || "";
                const m = cls.match(/\\b([wb])([pnbrqk])\\b/) || dp.match(/^([wb])([pnbrqk])$/i);
                if (!m) return;
                let file = -1, rank = -1;
                const sm = cls.match(/\\bsquare-(\\d)(\\d)\\b/);
                if (sm) { file = parseInt(sm[1], 10) - 1; rank = parseInt(sm[2], 10) - 1; }
                else {
                  const pr = n.getBoundingClientRect();
                  const vc = Math.max(0, Math.min(7, Math.floor((pr.left + pr.width / 2 - rect.left) / sqW)));
                  const vr = Math.max(0, Math.min(7, Math.floor((pr.top + pr.height / 2 - rect.top) / sqH)));
                  file = ori === "b" ? 7 - vc : vc;
                  rank = ori === "b" ? vr : 7 - vr;
                }
                if (file < 0 || file > 7 || rank < 0 || rank > 7) return;
                grid[7 - rank][file] = m[1].toLowerCase() === "w" ? m[2].toUpperCase() : m[2].toLowerCase();
                matched++;
              });
              if (matched < 2) return null;
              const fenRows = grid.map((r) => {
                let e = 0, out = "";
                r.forEach((c) => { if (!c) e++; else { if (e) { out += e; e = 0; } out += c; } });
                if (e) out += e;
                return out;
              });
              const fen = fenRows.join("/") + " " + turn + " - - 0 1";
              return { el, rect, ori, fen };
            }
            return null;
          }

          const orb = document.createElement("button");
          orb.setAttribute("aria-label", "NEXORA BRAWL");
          orb.style.cssText = "position:fixed;z-index:2147483647;width:56px;height:56px;border-radius:9999px;border:1.5px solid rgba(168,85,247,.75);background:radial-gradient(circle at 32% 28%,rgba(126,34,206,.78),rgba(20,10,40,.96) 62%,rgba(4,3,9,1));box-shadow:0 10px 26px rgba(0,0,0,.78),0 0 22px rgba(147,51,234,.5);color:#f5f3ff;display:flex;align-items:center;justify-content:center;touch-action:none;-webkit-user-select:none;padding:0;left:" + state.pos.x + "px;top:" + state.pos.y + "px;";
          orb.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M5.5 18.5V5.5L18.5 18.5V5.5" stroke="#f5f3ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

          const panel = document.createElement("div");
          panel.style.cssText = "position:fixed;z-index:2147483647;width:288px;border-radius:16px;padding:12px;background:rgba(9,6,17,.94);border:1px solid rgba(168,85,247,.45);box-shadow:0 20px 50px rgba(0,0,0,.85);color:#fff;font-family:-apple-system,sans-serif;display:none;left:16px;bottom:92px;";

          const svgLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svgLayer.style.cssText = "position:fixed;pointer-events:none;z-index:2147483645;";

          document.documentElement.appendChild(svgLayer);
          document.documentElement.appendChild(orb);
          document.documentElement.appendChild(panel);

          function drawMoveArrow(boardInfo, uci) {
            if (!boardInfo || !uci || uci.length < 4 || !state.scanning) { svgLayer.innerHTML = ""; return; }
            const r = boardInfo.rect;
            svgLayer.style.left = r.left + "px";
            svgLayer.style.top = r.top + "px";
            svgLayer.style.width = r.width + "px";
            svgLayer.style.height = r.height + "px";
            svgLayer.setAttribute("viewBox", "0 0 800 800");
            const files = "abcdefgh";
            const fc = files.indexOf(uci[0]), fr = 8 - Number(uci[1]);
            const tc = files.indexOf(uci[2]), tr = 8 - Number(uci[3]);
            if (fc < 0 || tc < 0 || fr < 0 || fr > 7 || tr < 0 || tr > 7) return;
            const ori = boardInfo.ori;
            const x1 = (ori === "b" ? 7 - fc : fc) * 100 + 50, y1 = (ori === "b" ? 7 - fr : fr) * 100 + 50;
            const x2 = (ori === "b" ? 7 - tc : tc) * 100 + 50, y2 = (ori === "b" ? 7 - tr : tr) * 100 + 50;
            svgLayer.innerHTML =
              '<rect x="' + (x1 - 48) + '" y="' + (y1 - 48) + '" width="96" height="96" rx="10" fill="rgba(88,28,135,0.48)" stroke="#9333EA" stroke-width="4"/>' +
              '<rect x="' + (x2 - 48) + '" y="' + (y2 - 48) + '" width="96" height="96" rx="10" fill="rgba(168,85,247,0.38)" stroke="#E9D5FF" stroke-width="4"/>' +
              '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#E9D5FF" stroke-width="10" stroke-linecap="round"/>';
          }

          async function tickScan() {
            if (!state.scanning) return;
            if (window.NexusBrawlFairPlay) {
              const hasClock = Boolean(document.querySelector(".clock-time-monospace, .rclock-top .time, [data-clock]"));
              const fp = window.NexusBrawlFairPlay.classifyPageFairPlay(window.location.href, hasClock);
              if (fp.isLivePvpLocked) {
                svgLayer.innerHTML = "";
                state.lastSuggestion = { san: "FAIR-PLAY LOCKED", evalLabel: "PvP" };
                renderPanel();
                return;
              }
            }
            const b = scrapeBoard();
            if (!b) return;
            if (window.NexusBrawlSharedCore && window.NexusBrawlSharedCore.validateChessPosition) {
              const chk = window.NexusBrawlSharedCore.validateChessPosition(b.fen);
              if (!chk || !chk.valid) return;
              b.fen = chk.fen;
            }
            const sig = b.fen + "|" + state.botId;
            if (sig === state.lastSig && state.lastSuggestion) {
              drawMoveArrow(b, state.lastSuggestion.uci);
              return;
            }
            state.lastSig = sig;
            const localRes = await evaluateOffline(b.fen, state.botId, state.timeLoopMs);
            if (localRes && localRes.valid) {
              state.lastSuggestion = { san: localRes.bestMoveSan, uci: localRes.bestMoveUci, evalLabel: localRes.evalLabel };
              drawMoveArrow(b, localRes.bestMoveUci);
              renderPanel();
            }
          }

          function restartTimer() {
            if (state.timer) clearInterval(state.timer);
            if (state.scanning) {
              tickScan();
              state.timer = setInterval(tickScan, state.timeLoopMs);
            }
          }

          function renderPanel() {
            const bot = BOTS.find((b) => b.id === state.botId) || BOTS[0] || { name: "THE STRATEGIST", rating: 1800 };
            const elo = (bot.isInfinit || bot.isUnrated) ? "∞" : bot.rating;
            const sugHtml = state.lastSuggestion
              ? '<div style="margin-bottom:8px;padding:8px 10px;border-radius:10px;background:rgba(124,58,237,.18);border:1px solid rgba(168,85,247,.38);display:flex;justify-content:space-between;align-items:center;"><strong style="font-size:15px;">' + state.lastSuggestion.san + '</strong><span style="font-family:monospace;color:#38bdf8;font-size:12px;">' + (state.lastSuggestion.evalLabel || "0.00") + '</span></div>'
              : '';
            panel.style.display = state.open ? "block" : "none";
            panel.innerHTML =
              '<div style="font-size:11px;font-weight:700;letter-spacing:.12em;color:#d8b4fe;margin-bottom:8px;">BRAWL · ' + (state.scanning ? "SCANNING" : "STANDBY") + '</div>' +
              sugHtml +
              '<button data-act="side" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>WHICH PLAY?</span><span style="color:#d8b4fe">' + state.whichPlay.toUpperCase() + '</span></button>' +
              '<button data-act="bot" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>SWITCH (' + BOTS.length + ')</span><span style="color:#d8b4fe">' + bot.name.toUpperCase() + ' (' + elo + ')</span></button>' +
              '<button data-act="loop" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>TIME LOOP</span><span style="color:#d8b4fe">' + (state.timeLoopMs / 1000).toFixed(1) + 's</span></button>' +
              '<button data-act="scan" style="width:100%;min-height:46px;border-radius:10px;border:1px solid rgba(192,132,252,.8);background:' + (state.scanning ? "rgba(109,40,217,.9)" : "rgba(38,22,68,.95)") + ';color:#fff;font-weight:700;font-size:13px;letter-spacing:.08em;">' + (state.scanning ? "STOP" : "SCAN") + '</button>';
          }

          panel.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-act]");
            if (!btn) return;
            const act = btn.getAttribute("data-act");
            if (act === "side") {
              const order = ["auto", "w", "b"];
              state.whichPlay = order[(order.indexOf(state.whichPlay) + 1) % order.length];
            } else if (act === "bot" && BOTS.length) {
              const i = BOTS.findIndex((b) => b.id === state.botId);
              state.botId = BOTS[(i + 1) % BOTS.length].id;
            } else if (act === "loop") {
              const vals = [500, 1000, 1800, 3000];
              const i = vals.findIndex((v) => v >= state.timeLoopMs);
              state.timeLoopMs = vals[(i + 1) % vals.length];
            } else if (act === "scan") {
              state.scanning = !state.scanning;
              if (!state.scanning) { svgLayer.innerHTML = ""; state.lastSig = null; }
            }
            save();
            restartTimer();
            renderPanel();
          });

          let dragging = false, moved = false, startX = 0, startY = 0, origX = 0, origY = 0;
          orb.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            orb.setPointerCapture(e.pointerId);
            dragging = true; moved = false;
            startX = e.clientX; startY = e.clientY;
            origX = state.pos.x; origY = state.pos.y;
          });
          orb.addEventListener("pointermove", (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if (!moved && Math.hypot(dx, dy) > 7) moved = true;
            if (moved) {
              state.pos.x = Math.max(8, Math.min(window.innerWidth - 64, origX + dx));
              state.pos.y = Math.max(8, Math.min(window.innerHeight - 64, origY + dy));
              orb.style.left = state.pos.x + "px";
              orb.style.top = state.pos.y + "px";
            }
          });
          orb.addEventListener("pointerup", () => {
            if (!dragging) return;
            dragging = false;
            if (moved) save();
            else { state.open = !state.open; renderPanel(); }
          });
        })();
        """
    }
}
