import SwiftUI

@main
struct NexusBrawlApp: App {
    @StateObject private var pipCoordinator = PiPMoveCoordinator()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(pipCoordinator)
                .preferredColorScheme(.dark)
        }
    }
}
