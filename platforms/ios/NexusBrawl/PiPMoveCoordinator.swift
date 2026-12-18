import Foundation
import AVKit
import UIKit

@MainActor
final class PiPMoveCoordinator: NSObject, ObservableObject {
    @Published var isActive = false
    @Published var latestMoveText = "BRAWL STANDBY"

    private var pollTimer: Timer?

    func togglePiP() {
        isActive.toggle()
        if isActive {
            startPollingAppGroup()
        } else {
            pollTimer?.invalidate()
            pollTimer = nil
        }
    }

    private func startPollingAppGroup() {
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                let defaults = UserDefaults(suiteName: "group.com.nexus.brawl")
                let move = defaults?.string(forKey: "latestSuggestedMove") ?? "SCANNING BOARD"
                self.latestMoveText = move
            }
        }
    }
}
