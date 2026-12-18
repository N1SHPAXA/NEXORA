import SwiftUI
import WebKit
import ReplayKit

struct ContentView: View {
    @EnvironmentObject private var pipCoordinator: PiPMoveCoordinator
    @AppStorage("nexusServerUrl") private var serverUrl = "http://localhost:3000"
    @AppStorage("activeSiteUrl") private var activeSiteUrl = "https://www.chess.com/play/online"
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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("NEXUS BRAWL · iOS & iPadOS")
                    .font(.title3.bold())
                    .foregroundColor(.white)

                Text("Apple iOS restricts floating overlays over unrelated third-party native apps. NEXUS BRAWL uses two Apple-compliant paths:")
                    .font(.subheadline)
                    .foregroundColor(Color(white: 0.78))

                VStack(alignment: .leading, spacing: 8) {
                    Text("1. Safari Web Extension (Recommended)")
                        .font(.headline)
                        .foregroundColor(Color(red: 0.85, green: 0.71, blue: 1.0))
                    Text("Open Settings -> Safari -> Extensions -> Enable NEXUS BRAWL to show the circular floating orb and purple move arrows inside Safari on Chess.com, Lichess, and NEXUS.")
                        .font(.footnote)
                        .foregroundColor(Color(white: 0.72))
                }
                .padding(14)
                .background(Color(red: 0.08, green: 0.05, blue: 0.14))
                .cornerRadius(14)

                VStack(alignment: .leading, spacing: 8) {
                    Text("2. ReplayKit Broadcast + Picture-in-Picture")
                        .font(.headline)
                        .foregroundColor(Color(red: 0.85, green: 0.71, blue: 1.0))
                    Text("Start a screen broadcast to analyze boards outside Safari and display the live best move in an iOS Picture-in-Picture readout.")
                        .font(.footnote)
                        .foregroundColor(Color(white: 0.72))

                    HStack(spacing: 12) {
                        ReplayKitBroadcastButton(serverUrl: serverUrl)
                            .frame(width: 48, height: 48)
                        Button(pipCoordinator.isActive ? "Stop PiP Readout" : "Start PiP Readout") {
                            pipCoordinator.togglePiP()
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.49, green: 0.13, blue: 0.81))
                    }
                }
                .padding(14)
                .background(Color(red: 0.08, green: 0.05, blue: 0.14))
                .cornerRadius(14)

                VStack(alignment: .leading, spacing: 8) {
                    Text("NEXUS Engine Server URL")
                        .font(.caption.bold())
                        .foregroundColor(Color(white: 0.7))
                    TextField("https://your-nexus-host", text: $serverUrl)
                        .textFieldStyle(.roundedBorder)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)

                    Text("Built-in Chess Browser URL")
                        .font(.caption.bold())
                        .foregroundColor(Color(white: 0.7))
                        .padding(.top, 6)
                    TextField("https://www.chess.com/play/online", text: $activeSiteUrl)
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
    }
}

private struct ReplayKitBroadcastButton: UIViewRepresentable {
    let serverUrl: String

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 48, height: 48))
        picker.preferredExtension = "com.nexus.brawl.BroadcastUpload"
        picker.showsMicrophoneButton = false
        if let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") {
            defaults.set(serverUrl, forKey: "nexusServerUrl")
        }
        return picker
    }

    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {
        if let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") {
            defaults.set(serverUrl, forKey: "nexusServerUrl")
        }
    }
}

private struct BrawlWebArenaView: UIViewRepresentable {
    let siteUrlString: String
    let serverUrl: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true

        let injectedScript = WKUserScript(
            source: Self.buildBrawlInjectionJS(serverUrl: serverUrl),
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(injectedScript)

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.03, green: 0.02, blue: 0.06, alpha: 1)
        if let url = URL(string: siteUrlString) {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        // Keep current session active without reloading on every render
    }

    private static func buildBrawlInjectionJS(serverUrl: String) -> String {
        let safeUrl = serverUrl.replacingOccurrences(of: "\"", with: "")
        return """
        (function() {
          if (window.__NEXUS_IOS_BRAWL__) return;
          window.__NEXUS_IOS_BRAWL__ = true;
          const SERVER = "\(safeUrl)";
          const STORAGE_KEY = "nexus_ios_brawl_state_v1";
          const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { return {}; } })();
          const state = {
            open: false,
            scanning: false,
            whichPlay: saved.whichPlay || "auto",
            botId: saved.botId || "nexus-balanced",
            timeLoopMs: Number(saved.timeLoopMs) || 1000,
            pos: saved.pos || { x: Math.max(12, window.innerWidth - 74), y: Math.max(80, window.innerHeight - 170) },
            bots: [
              { id: "nexus-tactician", name: "Tactician", elo: 2150 },
              { id: "nexus-balanced", name: "Balanced", elo: 1850 },
              { id: "nexus-gm", name: "Grandmaster", elo: 2500 }
            ],
            lastSig: null,
            timer: null
          };
          const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ whichPlay: state.whichPlay, botId: state.botId, timeLoopMs: state.timeLoopMs, pos: state.pos })); } catch {} };

          const orb = document.createElement("button");
          orb.setAttribute("aria-label", "NEXUS BRAWL");
          orb.style.cssText = "position:fixed;z-index:2147483647;width:56px;height:56px;border-radius:9999px;border:1.5px solid rgba(168,85,247,.75);background:radial-gradient(circle at 32% 28%,rgba(126,34,206,.78),rgba(20,10,40,.96) 62%,rgba(4,3,9,1));box-shadow:0 10px 26px rgba(0,0,0,.78),0 0 22px rgba(147,51,234,.5);color:#f5f3ff;display:flex;align-items:center;justify-content:center;touch-action:none;-webkit-user-select:none;padding:0;left:" + state.pos.x + "px;top:" + state.pos.y + "px;";
          orb.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M5.5 18.5V5.5L18.5 18.5V5.5" stroke="#f5f3ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

          const panel = document.createElement("div");
          panel.style.cssText = "position:fixed;z-index:2147483647;width:272px;border-radius:16px;padding:12px;background:rgba(9,6,17,.94);border:1px solid rgba(168,85,247,.45);box-shadow:0 20px 50px rgba(0,0,0,.85);color:#fff;font-family:-apple-system,sans-serif;display:none;left:16px;bottom:92px;";

          const svgLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svgLayer.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483645;";

          document.documentElement.appendChild(svgLayer);
          document.documentElement.appendChild(orb);
          document.documentElement.appendChild(panel);

          function renderPanel() {
            const bot = state.bots.find((b) => b.id === state.botId) || state.bots[0];
            panel.style.display = state.open ? "block" : "none";
            panel.innerHTML =
              '<div style="font-size:11px;font-weight:700;letter-spacing:.12em;color:#d8b4fe;margin-bottom:8px;">BRAWL · ' + (state.scanning ? "SCANNING" : "STANDBY") + '</div>' +
              '<button data-act="side" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>WHICH PLAY?</span><span style="color:#d8b4fe">' + state.whichPlay.toUpperCase() + '</span></button>' +
              '<button data-act="bot" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>SWITCH</span><span style="color:#d8b4fe">' + bot.name.toUpperCase() + ' (' + bot.elo + ')</span></button>' +
              '<button data-act="loop" style="width:100%;min-height:44px;margin-bottom:8px;border-radius:10px;border:1px solid rgba(139,92,246,.45);background:rgba(24,16,42,.92);color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 12px;font-weight:600;font-size:12px;"><span>TIME LOOP</span><span style="color:#d8b4fe">' + (state.timeLoopMs / 1000).toFixed(1) + 's</span></button>' +
              '<button data-act="scan" style="width:100%;min-height:46px;border-radius:10px;border:1px solid rgba(192,132,252,.8);background:' + (state.scanning ? "rgba(109,40,217,.9)" : "rgba(38,22,68,.95)") + ';color:#fff;font-weight:700;font-size:13px;letter-spacing:.08em;">' + (state.scanning ? "STOP" : "SCAN") + '</button>';
          }

          panel.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-act]");
            if (!btn) return;
            const act = btn.getAttribute("data-act");
            if (act === "side") {
              const order = ["auto", "white", "black"];
              state.whichPlay = order[(order.indexOf(state.whichPlay) + 1) % order.length];
            } else if (act === "bot") {
              const i = state.bots.findIndex((b) => b.id === state.botId);
              state.botId = state.bots[(i + 1) % state.bots.length].id;
            } else if (act === "loop") {
              const vals = [500, 1000, 1800, 3000];
              const i = vals.findIndex((v) => v >= state.timeLoopMs);
              state.timeLoopMs = vals[(i + 1) % vals.length];
            } else if (act === "scan") {
              state.scanning = !state.scanning;
              if (!state.scanning) svgLayer.innerHTML = "";
            }
            save();
            renderPanel();
          });

          document.addEventListener("pointerdown", (e) => {
            if (state.open && !panel.contains(e.target) && !orb.contains(e.target)) {
              state.open = false;
              renderPanel();
            }
          });

          let dragging = false, moved = false, startX = 0, startY = 0, origX = 0, origY = 0, holdTimer = null;
          orb.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            orb.setPointerCapture(e.pointerId);
            dragging = true; moved = false;
            startX = e.clientX; startY = e.clientY;
            origX = state.pos.x; origY = state.pos.y;
            holdTimer = setTimeout(() => {
              state.scanning = false;
              state.open = false;
              svgLayer.innerHTML = "";
              orb.remove();
              panel.remove();
            }, 5000);
          });
          orb.addEventListener("pointermove", (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if (!moved && Math.hypot(dx, dy) > 7) {
              moved = true;
              clearTimeout(holdTimer);
            }
            if (moved) {
              state.pos.x = Math.max(8, Math.min(window.innerWidth - 64, origX + dx));
              state.pos.y = Math.max(8, Math.min(window.innerHeight - 64, origY + dy));
              orb.style.left = state.pos.x + "px";
              orb.style.top = state.pos.y + "px";
            }
          });
          orb.addEventListener("pointerup", () => {
            clearTimeout(holdTimer);
            if (!dragging) return;
            dragging = false;
            if (moved) save();
            else { state.open = !state.open; renderPanel(); }
          });
        })();
        """
    }
}
