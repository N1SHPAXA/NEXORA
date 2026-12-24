import Foundation
import AVKit
import AVFoundation
import CoreMedia
import CoreVideo
import UIKit
import SwiftUI

/// Drives an Apple-compliant Picture-in-Picture window using AVPictureInPictureController +
/// AVSampleBufferDisplayLayer so users switching out to Safari or another app continue seeing
/// live ReplayKit move recommendations without violating iOS windowing rules.
@MainActor
final class PiPMoveCoordinator: NSObject, ObservableObject, AVPictureInPictureControllerDelegate, AVPictureInPictureSampleBufferPlaybackDelegate {
    @Published var isActive = false
    @Published var isSupported = AVPictureInPictureController.isPictureInPictureSupported()
    @Published var latestMoveText = "BRAWL STANDBY"
    @Published var latestFromToText = ""
    @Published var latestEvalText = "0.00"
    @Published var latestStatusText = "Ready for ReplayKit or Safari"
    @Published var latestFenText = ""
    @Published var latestResolutionText = ""

    let displayLayer = AVSampleBufferDisplayLayer()
    private var pipController: AVPictureInPictureController?
    private var renderTimer: Timer?
    private var timebase: CMTimebase?
    private let appGroupId = "group.com.nexus.brawl"
    private let cardSize = CGSize(width: 384, height: 192)
    private var frameIndex: Int64 = 0

    override init() {
        super.init()
        displayLayer.videoGravity = .resizeAspect
        configureTimebase()
        setupPiPIfSupported()
        refreshFromAppGroup()
    }

    private func configureTimebase() {
        var tb: CMTimebase?
        CMTimebaseCreateWithSourceClock(allocator: kCFAllocatorDefault, sourceClock: CMClockGetHostTimeClock(), timebaseOut: &tb)
        if let tb {
            CMTimebaseSetTime(tb, time: .zero)
            CMTimebaseSetRate(tb, rate: 1.0)
            displayLayer.controlTimebase = tb
            timebase = tb
        }
    }

    func setupPiPIfSupported() {
        isSupported = AVPictureInPictureController.isPictureInPictureSupported()
        guard isSupported, pipController == nil else { return }
        let contentSource = AVPictureInPictureController.ContentSource(
            sampleBufferDisplayLayer: displayLayer,
            playbackDelegate: self
        )
        let ctrl = AVPictureInPictureController(contentSource: contentSource)
        ctrl.delegate = self
        ctrl.canStartPictureInPictureAutomaticallyFromInline = true
        pipController = ctrl
    }

    func togglePiP() {
        if isActive {
            stopPiP()
        } else {
            startPiP()
        }
    }

    func startPiP() {
        setupPiPIfSupported()
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            latestStatusText = "AudioSession setup warning: \(error.localizedDescription)"
        }

        enqueueCurrentFrame()
        startPollingAndRendering()

        guard let pipController else {
            latestStatusText = "Hardware PiP unavailable on this device/simulator (live feed active in-app)"
            isActive = true
            return
        }

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            if !pipController.isPictureInPictureActive {
                pipController.startPictureInPicture()
            }
            self.isActive = true
        }
    }

    func stopPiP() {
        renderTimer?.invalidate()
        renderTimer = nil
        if let pipController, pipController.isPictureInPictureActive {
            pipController.stopPictureInPicture()
        }
        isActive = false
    }

    func refreshFromAppGroup() {
        guard let defaults = UserDefaults(suiteName: appGroupId) else { return }
        let move = defaults.string(forKey: "latestSuggestedMove") ?? "BRAWL STANDBY"
        let fromTo = defaults.string(forKey: "latestFromTo") ?? ""
        let eval = defaults.string(forKey: "latestEval") ?? "0.00"
        let status = defaults.string(forKey: "latestStatus") ?? "Ready"
        let fen = defaults.string(forKey: "latestFen") ?? ""
        let res = defaults.string(forKey: "lastBroadcastResolution") ?? ""

        latestMoveText = move
        latestFromToText = fromTo
        latestEvalText = eval
        latestStatusText = status
        latestFenText = fen
        latestResolutionText = res
    }

    private func startPollingAndRendering() {
        renderTimer?.invalidate()
        renderTimer = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.refreshFromAppGroup()
                self.enqueueCurrentFrame()
            }
        }
    }

    private func enqueueCurrentFrame() {
        guard let sampleBuffer = renderMoveCardSampleBuffer() else { return }
        if displayLayer.status == .failed {
            displayLayer.flush()
        }
        displayLayer.enqueue(sampleBuffer)
    }

    private func renderMoveCardSampleBuffer() -> CMSampleBuffer? {
        let w = Int(cardSize.width)
        let h = Int(cardSize.height)
        var pixelBufferOut: CVPixelBuffer?
        let attrs: [String: Any] = [
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:] as [String: Any],
        ]
        guard CVPixelBufferCreate(
            kCFAllocatorDefault, w, h, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pixelBufferOut
        ) == kCVReturnSuccess, let pixelBuffer = pixelBufferOut else {
            return nil
        }

        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let base = CVPixelBufferGetBaseAddress(pixelBuffer),
              let ctx = CGContext(
                data: base,
                width: w,
                height: h,
                bitsPerComponent: 8,
                bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
              ) else {
            return nil
        }

        UIGraphicsPushContext(ctx)
        defer { UIGraphicsPopContext() }

        // Flip coordinate system for UIKit text drawing
        ctx.translateBy(x: 0, y: CGFloat(h))
        ctx.scaleBy(x: 1.0, y: -1.0)

        let bounds = CGRect(x: 0, y: 0, width: w, height: h)
        // Obsidian background
        UIColor(red: 0.03, green: 0.02, blue: 0.07, alpha: 1.0).setFill()
        ctx.fill(bounds)

        // Glowing electric-blue / violet border
        let borderRect = bounds.insetBy(dx: 4, dy: 4)
        let borderPath = UIBezierPath(roundedRect: borderRect, cornerRadius: 18)
        UIColor(red: 0.07, green: 0.05, blue: 0.14, alpha: 1.0).setFill()
        borderPath.fill()
        UIColor(red: 0.58, green: 0.25, blue: 0.96, alpha: 0.85).setStroke()
        borderPath.lineWidth = 2.5
        borderPath.stroke()

        // Brand tag
        let brandAttrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 13, weight: .bold),
            .foregroundColor: UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0),
        ]
        ("NEXORA BRAWL · LIVE PiP" as NSString).draw(at: CGPoint(x: 20, y: 18), withAttributes: brandAttrs)

        // Eval pill text
        let evalAttrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.monospacedSystemFont(ofSize: 16, weight: .bold),
            .foregroundColor: UIColor(red: 0.75, green: 0.52, blue: 0.99, alpha: 1.0),
        ]
        (latestEvalText as NSString).draw(at: CGPoint(x: w - 92, y: 16), withAttributes: evalAttrs)

        // Primary move SAN
        let moveAttrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 38, weight: .heavy),
            .foregroundColor: UIColor.white,
        ]
        (latestMoveText as NSString).draw(at: CGPoint(x: 20, y: 54), withAttributes: moveAttrs)

        // Squares
        let sqAttrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.monospacedSystemFont(ofSize: 18, weight: .semibold),
            .foregroundColor: UIColor(red: 0.85, green: 0.71, blue: 1.0, alpha: 1.0),
        ]
        (latestFromToText as NSString).draw(at: CGPoint(x: 20, y: 108), withAttributes: sqAttrs)

        // Status footer
        let statusAttrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 12, weight: .medium),
            .foregroundColor: UIColor(white: 0.72, alpha: 1.0),
        ]
        (latestStatusText as NSString).draw(in: CGRect(x: 20, y: h - 34, width: w - 40, height: 22), withAttributes: statusAttrs)

        var formatDesc: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(
            allocator: kCFAllocatorDefault, imageBuffer: pixelBuffer, formatDescriptionOut: &formatDesc
        ) == noErr, let desc = formatDesc else {
            return nil
        }

        frameIndex += 1
        let nowTime = CMTimebaseGetTime(timebase ?? CMClockGetHostTimeClock())
        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 3, timescale: 4),
            presentationTimeStamp: nowTime.isValid ? nowTime : CMTime(value: frameIndex * 3, timescale: 4),
            decodeTimeStamp: .invalid
        )
        var sampleBuf: CMSampleBuffer?
        CMSampleBufferCreateReadyWithImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescription: desc,
            sampleTiming: &timing,
            sampleBufferOut: &sampleBuf
        )
        return sampleBuf
    }

    // MARK: - AVPictureInPictureControllerDelegate

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        Task { @MainActor in self.isActive = true }
    }

    nonisolated func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        Task { @MainActor in
            self.isActive = false
            self.renderTimer?.invalidate()
            self.renderTimer = nil
        }
    }

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
        Task { @MainActor in
            self.latestStatusText = "PiP failed: \(error.localizedDescription)"
            self.isActive = false
        }
    }

    // MARK: - AVPictureInPictureSampleBufferPlaybackDelegate

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, setPlaying playing: Bool) {}

    nonisolated func pictureInPictureControllerTimeRangeForPlayback(_ pictureInPictureController: AVPictureInPictureController) -> CMTimeRange {
        CMTimeRange(start: .zero, duration: CMTime(value: 86_400, timescale: 1))
    }

    nonisolated func pictureInPictureControllerIsPlaybackPaused(_ pictureInPictureController: AVPictureInPictureController) -> Bool {
        false
    }

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}

    nonisolated func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, skipByInterval skipInterval: CMTime, completion completionHandler: @escaping () -> Void) {
        completionHandler()
    }
}

/// Hosts the AVSampleBufferDisplayLayer inside SwiftUI so iOS AVPictureInPictureController can detach it into PiP.
struct PiPSampleDisplayRepresentable: UIViewRepresentable {
    let coordinator: PiPMoveCoordinator

    func makeUIView(context: Context) -> PiPHostUIView {
        PiPHostUIView(displayLayer: coordinator.displayLayer)
    }

    func updateUIView(_ uiView: PiPHostUIView, context: Context) {
        uiView.setDisplayLayer(coordinator.displayLayer)
    }
}

final class PiPHostUIView: UIView {
    private var attachedLayer: AVSampleBufferDisplayLayer?

    init(displayLayer: AVSampleBufferDisplayLayer) {
        super.init(frame: .zero)
        setDisplayLayer(displayLayer)
    }

    required init?(coder: NSCoder) { nil }

    func setDisplayLayer(_ displayLayer: AVSampleBufferDisplayLayer) {
        if attachedLayer !== displayLayer {
            attachedLayer?.removeFromSuperlayer()
            layer.addSublayer(displayLayer)
            attachedLayer = displayLayer
        }
        displayLayer.frame = bounds
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        attachedLayer?.frame = bounds
    }
}
