// Used by build.py dev --run. LaunchServices gives the signed app its own
// privacy identity. Keep Vite alive until this particular instance exits.
import AppKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("OpenStudio launch failed: " + message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 2 else { fail("Expected a Debug app bundle.") }
let bundle = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    .resolvingSymlinksInPath()
guard bundle.lastPathComponent == "OpenStudio.app",
      bundle.deletingLastPathComponent().lastPathComponent == "Debug",
      Bundle(url: bundle)?.executableURL?.lastPathComponent == "OpenStudio" else {
    fail("No OpenStudio Debug app at \(bundle.path)")
}

let options = NSWorkspace.OpenConfiguration()
options.createsNewApplicationInstance = true
options.environment = ProcessInfo.processInfo.environment
let workspace = NSWorkspace.shared
let previous = Set(workspace.runningApplications.map(\.processIdentifier))
var owned: NSRunningApplication?
var observation: NSKeyValueObservation?
var stopping = false

// build.py signals the helper's group on Ctrl-C. The app itself is outside
// that group, and the launch completion can race with the signal.
signal(SIGTERM, SIG_IGN)
let stop = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
stop.setEventHandler {
    stopping = true
    owned?.terminate()
}
stop.resume()

workspace.openApplication(at: bundle, configuration: options) { app, error in
    DispatchQueue.main.async {
        guard let app = app else { fail(error?.localizedDescription ?? "Unknown LaunchServices error") }
        guard app.bundleURL?.resolvingSymlinksInPath() == bundle,
              !previous.contains(app.processIdentifier) else {
            fail("LaunchServices did not start a new copy of the requested build.")
        }
        owned = app
        print("Started OpenStudio (PID \(app.processIdentifier))")
        fflush(stdout)
        observation = app.observe(\.isTerminated, options: [.initial, .new]) { process, _ in
            if process.isTerminated { exit(0) }
        }
        if stopping { app.terminate() }
    }
}
RunLoop.main.run()
