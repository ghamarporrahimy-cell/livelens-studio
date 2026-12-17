import SwiftUI

@main
struct LiveLensApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                Color("LaunchBackground").ignoresSafeArea()
                WebWorkbenchView()
            }
            .preferredColorScheme(.dark)
        }
    }
}
