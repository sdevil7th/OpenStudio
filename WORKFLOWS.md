# OpenStudio development workflows

## Development

Run from the app repository root:

```sh
python build.py dev --run
```

The helper installs missing frontend dependencies, builds the frontend fallback
and Debug native app, then starts Vite on loopback port 5183. It verifies
the OpenStudio index and transformed entry from that specific Vite session
before enabling hot reload. Only the Debug child receives the verified-launch
flag. A cold dependency scan can delay the first response.

If Vite exits, cannot start or stays unverified for 45 seconds, the helper
stops its own server and compares the packaged files with the fresh
`frontend/dist` build. A matching copy opens without hot reload. Missing
or mismatched files stop the launch. This fallback leaves any other server
on port 5183 alone. A separately opened Debug executable still checks for
Vite and can load its packaged frontend. The packaged-UI overrides take
precedence for offline testing. The helper cleans up its child processes
on exit. C++ changes require a native rebuild.

If a Windows compile stops with MSVC `C1902`, restore the matching compiler
and PDB writer, then clean and rebuild the affected configuration. A failed
compile can leave an older object in place with an incomplete MSBuild header
dependency record. After changing a class layout this can produce a linked
executable that corrupts memory. Use `cmake --build build --config Debug --clean-first`
for a Debug recovery. The packaged WebView review checks the native process
exit as well as the UI assertions.

For a deterministic dependency install and manual build:

```sh
npm --prefix frontend ci
npm --prefix frontend run build
cmake --build build --config Debug
```

CMake must already be configured; `python build.py dev` performs that setup.
On Windows the Debug executable is
`build/OpenStudio_artefacts/Debug/OpenStudio.exe`. Its packaged fallback is the
copied `webui` directory beside the executable.

The Windows MSVC Debug host uses optimized code with debug symbols, `_DEBUG`,
the Debug CRT and assertions retained. This keeps shared inline audio helpers
optimized even when their linked definition comes from a UI or test file.
Stepping and local-variable inspection can be less direct than in unoptimized
code. The WebView2 JUCE module retains its `/O1` exception, and Debug links are
nonincremental so replaced helper definitions are selected afresh.

## Manual testing handoff

The user-facing command remains `python build.py dev --run`. After frontend or
native changes, build the latest frontend and run
`cmake --build build --config Debug` before handing off a candidate. No
pre-running server should be required. Stop task-owned Vite/npm/browser harness
processes and do not leave a task-owned process on port 5183.

A Debug build is evidence for that configuration only. Release and installed
WebView startup are qualified separately; see the
[release smoke checklist](docs/release-smoke-checklist.md).

## Offline support

Offline support runs in a separate, manually opened process after the DAW is closed.
Release packaging includes **OpenStudio Support** with its own runtime and separate
Windows, macOS and Linux launchers; users need no Python or terminal. Read [offline support](docs/offline-support.md)
for build commands, qualification, privacy review and platform limits. Source launch
remains `python tools/openstudio-support.py`. Test with
`python -m unittest tools.test_openstudio_support -v` and qualify the actual executable
with `python tools/test-packaged-support.py --bundle <runtime-folder>`. Tool-only
changes do not change native app/frontend assets or require a DAW rebuild.

Ordinary builds use `OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS=OFF`. For an explicitly
requested profiling reproduction only, configure a separate build directory with
`-DOPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS=ON`. This enables measurements that have
runtime cost; it is not the shipping performance baseline. Packaging validates
`OpenStudio.build-policy.json` and rejects missing, mismatched or instrumented
builds. Do not edit that generated policy to bypass the gate. An unavailable
callback measurement must remain `not_asserted` in qualification reports.


## Frontend checks

```sh
npm --prefix frontend run build
npm --prefix frontend test
```

The build runs dependency-notice validation, TypeScript and Vite. For app browser
flows, run from `frontend` after installing the browser dependencies required
by its Playwright configuration:

```sh
npx playwright install chromium
npm run test:e2e
```

These are the desktop app's frontend tests. The separate website repository has
its own build, browser and loading-performance checks. Browser automation is not
native audio, hardware or installed-package qualification; follow
[docs/testing.md](docs/testing.md) for those checks.

## Rebranding

The master, consumers and generation command are documented in
[docs/branding.md](docs/branding.md). After changing the master:

```sh
node tools/generate-icons.mjs
npm --prefix frontend run build
cmake --build build --config Debug
```

Rebuild the Release configuration before packaging a release. Native package
icons, frontend/browser icons, README images and website artwork have separate
consumers; follow the inventory and verify the candidate's visible icons.

## Production builds and releases

Production builds require reviewed notes in `docs/releases/<candidate-version>.md`:

```sh
python tools/validate-release-notes.py --version <candidate-version>
python build.py prod --version <candidate-version>
```

Replace the placeholder with the intended version. On Windows the executable is
under `build/OpenStudio_artefacts/Release/`; it ships with `webui`, runtime
libraries and supporting files. The frontend is copied into the package, not
embedded into a standalone executable. No Vite server is needed by the installed
app. A production build does not by itself create/publish every platform installer.

Follow [the release runbook](docs/release-runbook.md) for the Windows RC gate,
release notes, CI, runtime pinning, platform packaging and tag-driven publishing.
An app source push does not publish a release. AI runtime tags are separate;
rebuild them only when their inputs change. The website release dispatcher then
publishes the appcasts and manifests used by existing installations.

## macOS first launch

Follow [the release runbook](docs/release-runbook.md) and the installer notes for
the downloaded version. Verify its checksum, install to Applications, and use
**System Settings > Privacy & Security > Open Anyway** if macOS blocks an unsigned
build. Removing quarantine is a diagnostic action, not the normal installation
instruction or proof that a package is trustworthy.

## Repeated privacy prompts during Mac development

A microphone grant normally covers recording, monitoring and voice capture
in the same recognized app. Desktop, Documents, Downloads, removable volumes
and the microphone have separate privacy controls. Choose a project or library
folder with the native picker when that workflow offers it. A folder choice
can authorize the files beneath it. It cannot grant microphone access or
override restrictions on a different location or app.

The default Debug build verifies the updater helper and the entire app after
copying resources. It keeps a valid signature on an unchanged build. With no
configured certificate it uses local ad hoc signing. A changed ad hoc build
can require consent again. Use the same local Apple Development identity for
repeated builds when available. Xcode can manage a personal development
team with a free Apple Account, subject to renewal and feature limits.

1. Run `security find-identity -v -p codesigning` and identify the desired
   Apple Development certificate. The long hexadecimal value is its public
   fingerprint. If none is available, create the development identity through
   Xcode's account and certificate settings before configuring it.
2. In the project root, configure this build directory once, replacing
   `FINGERPRINT` with that certificate's 40 hexadecimal characters.
   `cmake -S . -B build -DOPENSTUDIO_MACOS_DEV_CODESIGN_IDENTITY=FINGERPRINT`
3. Use `python build.py dev --run` normally. No separate launcher is needed.
   On macOS the builder uses LaunchServices to open the signed Debug bundle
   through the Swift toolchain. Running the binary inside `Contents/MacOS`
   directly can attribute privacy decisions to the terminal or IDE. Check
   that the initial prompts name OpenStudio. Existing grants for a terminal
   or IDE may require a first approval for OpenStudio itself.
   The builder waits for that instance before stopping its Vite server.
   A configured identity must sign and verify successfully. A missing or
   inaccessible key stops the build. Changing identity may require new consent.
4. If the same dialog repeats within one launch, record the app name,
   category, time and build. Check the whole application with
   `codesign --verify --deep --strict --all-architectures build/OpenStudio_artefacts/Debug/OpenStudio.app`.
   Test the same build twice, then a changed build signed with the same key.
   Check microphone and selected project-folder access separately. A denied
   request must stay denied until the user changes it in Privacy & Security.

This setting applies to the normal CMake Debug build including its final
resource step. Release packaging has [its own checks](docs/release-runbook.md).
Keep privacy settings and Keychain trust intact. See Apple's
[code signing guidance](https://developer.apple.com/forums/thread/739988),
[development account options](https://developer.apple.com/help/account/basics/about-your-developer-account)
and [folder access explanation](https://developer.apple.com/forums/thread/125182).
