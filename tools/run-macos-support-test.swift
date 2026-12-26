// LaunchServices assigns the same privacy identity as a Finder launch.
// Supervise only the new disposable Support instance, never a user's session.
import AppKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 4, let seconds = Int(args[3]), (1...300).contains(seconds) else {
    fail("Expected the Support shortcut, report and timeout.")
}
let shortcut = URL(fileURLWithPath: args[1], isDirectory: true).resolvingSymlinksInPath()
guard shortcut.lastPathComponent == "OpenStudio Support.app",
      Bundle(url: shortcut)?.bundleIdentifier == "in.org.openstudio.support-shortcut",
      !FileManager.default.fileExists(atPath: args[2]) else {
    fail("Expected the OpenStudio Support shortcut and a new report.")
}
let workspace = NSWorkspace.shared
// Each launcher uses execv, preserving the PID. When LaunchServices calls
// back the process may already be running either nested helper.
let helper = shortcut.deletingLastPathComponent().appendingPathComponent(
    "OpenStudio.app/Contents/Helpers/OpenStudioSupport.app", isDirectory: true)
let expectedBundles = [shortcut, helper] + ["arm64", "x86_64"].map {
    helper.appendingPathComponent("Contents/Helpers/\($0)/OpenStudioSupport.app", isDirectory: true)
}
let previous = Set(workspace.runningApplications.map(\.processIdentifier))
let options = NSWorkspace.OpenConfiguration()
options.createsNewApplicationInstance = true
options.arguments = ["--self-test", args[2]]
var observation: NSKeyValueObservation?
var timedOut = false
let expiry = "Support timed out. Check the removable drive permission and retry in a fresh output directory."
workspace.openApplication(at: shortcut, configuration: options) { app, error in
    DispatchQueue.main.async {
        guard let app = app else { fail(error?.localizedDescription ?? "LaunchServices failed.") }
        guard !previous.contains(app.processIdentifier),
              let launched = app.bundleURL?.resolvingSymlinksInPath(),
              expectedBundles.contains(launched) else {
            fail("LaunchServices did not start a new copy of the requested Support launcher.")
        }
        observation = app.observe(\.isTerminated, options: [.initial, .new]) { running, _ in
            if running.isTerminated {
                if timedOut { fail(expiry) }
                exit(0)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds)) {
            guard !app.isTerminated else { return }
            timedOut = true
            app.terminate()
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                if !app.isTerminated { app.forceTerminate() }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { fail(expiry) }
            }
        }
    }
}
RunLoop.main.run()
