import ReplayKit
import CoreImage

/// ReplayKit Broadcast Upload Extension handler for capturing frames outside Safari on iOS/iPadOS.
/// Note: iOS broadcasts cannot render floating overlays directly on top of third-party apps;
/// results are shared via App Group to PiPMoveCoordinator for Picture-in-Picture readout.
class ReplayKitBroadcastHandler: RPBroadcastSampleHandler {

    private var lastAnalyzedAt: TimeInterval = 0
    private let ciContext = CIContext()

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        if let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") {
            defaults.set(true, forKey: "broadcastActive")
        }
    }

    override func broadcastFinished() {
        if let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") {
            defaults.set(false, forKey: "broadcastActive")
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }
        let now = Date().timeIntervalSince1970
        if now - lastAnalyzedAt < 1.2 { return }
        lastAnalyzedAt = now

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let image = CIImage(cvPixelBuffer: pixelBuffer)
        let extent = image.extent
        guard extent.width > 120, extent.height > 120 else { return }

        // Publish frame heartbeat to App Group for companion PiP coordinator
        if let defaults = UserDefaults(suiteName: "group.com.nexus.brawl") {
            defaults.set(now, forKey: "lastBroadcastFrameTs")
            defaults.set("\(Int(extent.width))x\(Int(extent.height))", forKey: "lastBroadcastResolution")
        }
    }
}
