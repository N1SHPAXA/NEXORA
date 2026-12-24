import ReplayKit
import Foundation
import CoreVideo

/// ReplayKit Broadcast Upload Extension handler for analyzing chessboards outside Safari on iOS/iPadOS.
/// Respects Fair-Play consent and live-PvP locks, validates FENs via BrawlChessCore, queries the
/// configured NEXORA server or falls back to local Swift alpha-beta search, and publishes moves to
/// App Group `group.com.nexus.brawl` for PiPMoveCoordinator.
class ReplayKitBroadcastHandler: RPBroadcastSampleHandler {

    private let appGroupId = "group.com.nexus.brawl"
    private let vision = BrawlBoardVisionIOS()
    private var lastAnalyzedAt: TimeInterval = 0
    private var lastEvaluatedKey = ""
    private var inFlight = false

    private lazy var urlSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 0.95
        cfg.timeoutIntervalForResource = 1.2
        return URLSession(configuration: cfg)
    }()

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        if let defaults = UserDefaults(suiteName: appGroupId) {
            defaults.set(true, forKey: "broadcastActive")
            defaults.set("BROADCAST ACTIVE · SCANNING", forKey: "latestStatus")
        }
    }

    override func broadcastFinished() {
        if let defaults = UserDefaults(suiteName: appGroupId) {
            defaults.set(false, forKey: "broadcastActive")
            defaults.set("BROADCAST STOPPED", forKey: "latestStatus")
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }
        let now = Date().timeIntervalSince1970
        if inFlight || (now - lastAnalyzedAt < 1.15) { return }

        guard let defaults = UserDefaults(suiteName: appGroupId) else { return }
        let consentGranted = defaults.bool(forKey: "brawlScreenConsentGranted")
        guard consentGranted else {
            lastAnalyzedAt = now
            defaults.set("CONSENT REQUIRED IN APP", forKey: "latestStatus")
            defaults.set("OPEN NEXORA BRAWL", forKey: "latestSuggestedMove")
            defaults.set(now, forKey: "latestUpdateTs")
            return
        }

        let fairPlayStrict = defaults.object(forKey: "brawlFairPlayStrict") as? Bool ?? true
        let contextMode = defaults.string(forKey: "brawlContext") ?? "analysis"
        if fairPlayStrict && contextMode == "pvp_live" {
            lastAnalyzedAt = now
            defaults.set("PAUSED · FAIR-PLAY PVP LOCK", forKey: "latestStatus")
            defaults.set("FAIR-PLAY PAUSED", forKey: "latestSuggestedMove")
            defaults.set("", forKey: "latestFromTo")
            defaults.set(now, forKey: "latestUpdateTs")
            return
        }

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastAnalyzedAt = now

        let preferredTurn = defaults.string(forKey: "brawlPreferredTurn") ?? "auto"
        let botId = defaults.string(forKey: "brawlSelectedBotId") ?? "bot_strategist_1800"
        let serverUrl = defaults.string(forKey: "nexusServerUrl") ?? ""

        let srcW = CVPixelBufferGetWidth(pixelBuffer)
        let srcH = CVPixelBufferGetHeight(pixelBuffer)
        defaults.set(now, forKey: "lastBroadcastFrameTs")
        defaults.set("\(srcW)x\(srcH)", forKey: "lastBroadcastResolution")

        guard let detection = vision.detectBoard(pixelBuffer: pixelBuffer, preferredTurn: preferredTurn) else {
            defaults.set("NO CHESSBOARD DETECTED", forKey: "latestStatus")
            defaults.set(now, forKey: "latestUpdateTs")
            return
        }

        let evalKey = "\(detection.fen)|\(botId)"
        if evalKey == lastEvaluatedKey {
            defaults.set("BOARD LOCKED · LIVE", forKey: "latestStatus")
            return
        }

        inFlight = true
        let bot = BrawlChessCore.bot(for: botId)
        defaults.set(detection.fen, forKey: "latestFen")

        suggestFromServerOrLocal(
            fen: detection.fen,
            bot: bot,
            serverUrl: serverUrl
        ) { [weak self] analysis in
            guard let self else { return }
            self.inFlight = false
            if let analysis {
                self.lastEvaluatedKey = evalKey
                defaults.set(analysis.bestMoveSan, forKey: "latestSuggestedMove")
                defaults.set("\(analysis.fromSquare) -> \(analysis.toSquare)", forKey: "latestFromTo")
                defaults.set(analysis.evalLabel, forKey: "latestEval")
                defaults.set(analysis.botName, forKey: "latestBotName")
                defaults.set(analysis.engineSource, forKey: "latestEngineSource")
                defaults.set("LIVE · \(analysis.engineSource.uppercased())", forKey: "latestStatus")
            } else {
                defaults.set("POSITION VERIFIED · NO LEGAL MOVE", forKey: "latestStatus")
            }
            defaults.set(Date().timeIntervalSince1970, forKey: "latestUpdateTs")
        }
    }

    private func suggestFromServerOrLocal(
        fen: String,
        bot: BrawlBotSpec,
        serverUrl: String,
        completion: @escaping (BrawlLocalAnalysis?) -> Void
    ) {
        let trimmed = serverUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: "\(trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/chess/brawl/suggest") else {
            completion(BrawlChessCore.evaluateLocally(fen: fen, botId: bot.id, movetimeMs: bot.moveTimeMs))
            return
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "fen": fen,
            "botId": bot.id,
            "movetimeMs": max(300, min(1100, bot.moveTimeMs)),
            "speed": "fast",
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        urlSession.dataTask(with: req) { data, response, error in
            if error == nil,
               let http = response as? HTTPURLResponse,
               (200..<300).contains(http.statusCode),
               let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let san = json["bestMoveSan"] as? String,
               let uci = json["bestMoveUci"] as? String,
               uci.count >= 4 {
                let fromSq = String(uci.prefix(2))
                let toSq = String(uci.dropFirst(2).prefix(2))
                let evalLabel = (json["evalLabel"] as? String) ?? "0.00"
                let scoreCp = (json["scoreCp"] as? Int) ?? 0
                let depth = (json["depth"] as? Int) ?? 1
                completion(
                    BrawlLocalAnalysis(
                        valid: true,
                        fen: fen,
                        bestMoveUci: uci,
                        bestMoveSan: san,
                        fromSquare: fromSq,
                        toSquare: toSq,
                        evalLabel: evalLabel,
                        scoreCp: scoreCp,
                        depth: depth,
                        botName: bot.name,
                        engineSource: "nexus-server"
                    )
                )
                return
            }
            completion(BrawlChessCore.evaluateLocally(fen: fen, botId: bot.id, movetimeMs: bot.moveTimeMs))
        }.resume()
    }
}
