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
// execv preserves the PID. Only accept the launcher or its own native child.
let expectedBundles = [shortcut] + ["arm64", "x86_64"].map {
    shortcut.appendingPathComponent("Contents/Helpers/\($0)/OpenStudioSupport.app", isDirectory: true)
}
let previous = Set(workspace.runningApplications.map(\.processIdentifier))
let options = NSWorkspace.OpenConfiguration()
options.createsNewApplicationInstance = true
options.arguments = ["--self-test", args[2]]
// A LaunchServices child can inherit the build's removable-volume TMPDIR.
// Keep the diagnostic fixtures with the report, even for an external build.
let scratch = URL(fileURLWithPath: args[2]).deletingLastPathComponent().path
options.environment = ["TMPDIR": scratch, "TMP": scratch, "TEMP": scratch]
let expiry = "OpenStudio Support did not exit within \(seconds) seconds. Check the logged-in desktop for a launch alert."
// Keep the exact verified LaunchServices handle alive until exit. KVO of
// isTerminated can outlive the observed app when a privacy prompt times out.
func waitForExit(_ app: NSRunningApplication, until deadline: DispatchTime) {
    if app.isTerminated { exit(0) }
    if DispatchTime.now() < deadline {
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) {
            waitForExit(app, until: deadline)
        }
        return
    }
    app.terminate()
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
        if !app.isTerminated { app.forceTerminate() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { fail(expiry) }
    }
}
workspace.openApplication(at: shortcut, configuration: options) { app, error in
    DispatchQueue.main.async {
        guard let app = app else { fail(error?.localizedDescription ?? "LaunchServices failed.") }
        guard !previous.contains(app.processIdentifier),
              let launched = app.bundleURL?.resolvingSymlinksInPath(),
              expectedBundles.contains(launched) else {
            fail("LaunchServices did not start a new copy of the requested Support launcher.")
        }
        waitForExit(app, until: .now() + .seconds(seconds))
    }
}
RunLoop.main.run()
