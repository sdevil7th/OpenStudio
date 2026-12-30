# Optional automatic sync at desktop login

The desktop companion can watch a single connected project after login on macOS or Linux. The exporter creates an **inactive file for review**. It never installs a service, starts a process, registers a job, authorizes an account or changes your connection. You control activation. There is no hosted service or recurring fee.

## Prepare an inactive export

1. Finish setup for [Google Drive](drive.md) or [Hugging Face](huggingface.md). Complete a verified transfer with `--once`. If a watcher is running, stop it with Ctrl+C. Keep your recovery code separately.
2. Use the same Python virtual environment you intend to run after login. Use a trusted checkout, environment and project folder that will remain available at login. On this Mac keep them and the staging directory on the mounted the external SSD. Choose a private staging directory you own, separate from the project. Do not use a shared or synced destination for the export.
3. From the app checkout run one command with your selected provider and the appropriate local paths.

```sh
python3 tools/platform/sync_login.py google --folder "PROJECT_FOLDER" --export-dir "PRIVATE_DIRECTORY"
```

```sh
python3 tools/platform/sync_login.py huggingface --folder "PROJECT_FOLDER" --export-dir "PRIVATE_DIRECTORY"
```

The exporter checks the native credential store, the encrypted project marker and the verification ledger. It requires no connection to either API. The default idle polling interval is 150 seconds. You may add `--interval` with a value from 60 to 240. New local edits are checked sooner.

Inspect the output on your machine. It includes absolute paths to the virtual environment interpreter, `tools/platform/sync.py` and the project folder. It includes the provider, interval and a label derived from the local path. It contains no recovery code or provider credential. The file reveals local paths, which may contain personal names. Keep it private. The commands below are optional. They install a **user** login service and start automatic transfers when you choose to enable it. Never run them as root.

## macOS

The export ends in `.plist.export`. Replace `EXPORTED_PATH` with its full path. Use the same shell for the following steps. If the target exists, stop and review the previous definition before replacing it.

```sh
src="EXPORTED_PATH"
name="$(basename "$src" .export)"
label="$(basename "$name" .plist)"
target="$HOME/Library/LaunchAgents/$name"
domain="gui/$(id -u)"
plutil -lint "$src"
plutil -p "$src"
```

After confirming the reviewed file and target, enable login sync for this user only.

```sh
mkdir -p "$HOME/Library/LaunchAgents"
test ! -e "$target" && test ! -L "$target" && install -m 600 "$src" "$target" && launchctl bootstrap "$domain" "$target"
launchctl print "$domain/$label"
```

The definition uses an explicit argument list, launches once per GUI login and does not continuously restart. Review background item approval and file access in System Settings if needed. To disable it now and prevent future starts, run the following with the same variables. Confirm the correct file is selected. If the service is already unloaded, remove just its definition.

```sh
launchctl bootout "$domain/$label"
rm -i "$target"
```

Apple describes user jobs in [Creating launchd jobs](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html). Consult `man launchctl` and `man launchd.plist` for your installed system.

## Linux with a systemd user manager

The export ends in `.service.export`. A usable, unlocked Secret Service keyring is required. Replace `EXPORTED_PATH` with the full exported path. Check the command, target and profile first.

```sh
src="EXPORTED_PATH"
name="$(basename "$src" .export)"
folder="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
target="$folder/$name"
cat "$src"
```

After review, install and verify the user unit. If a definition already exists or verification fails, resolve the issue before enabling the service.

```sh
mkdir -p "$folder"
test ! -e "$target" && test ! -L "$target" && install -m 600 "$src" "$target" && systemd-analyze --user verify "$target"
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now "$name"
systemctl --user status "$name"
```

To stop automatic sync now and prevent future starts, use the same variables and remove the installed unit.

```sh
systemctl --user disable --now "$name"
rm -i "$target"
systemctl --user daemon-reload
```

The user manager’s default target controls startup. If user lingering is enabled, this can be earlier than login or extend beyond logout. The exporter does not enable lingering. The unit uses a fixed [command line](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) with environment expansion disabled. See [systemctl](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) for user unit lifecycle.

## Recovery and disconnection

- Check the delivery status in Studio after login. The watcher retries transient network errors. Missing disks, a locked credential store, revoked authorization or changed folder access may stop it. Automatic restart on failure is disabled. Confirm the storage and authorization are available before a manual restart. No automatic login or billing upgrade occurs.
- Stop and remove the login service **before** disconnecting or changing the destination. Then use `python3 tools/platform/sync.py google --folder "PROJECT_FOLDER" --disconnect` or substitute `huggingface`. Follow the provider guide for remote authorization revocation. Existing files are retained. An old login definition cannot set up a disconnected project.
- Re-export and review if the checkout, virtual environment or project path moves. Only run code from a trusted checkout. The definition runs the code at the selected path, including future updates.

## Development log

27 December 2026 · Added a local-only exporter with explicit per-project binding, read-only OS credential checks, inactive file suffix, owner-only permissions and no installation step in code. The first negative path fixture accidentally requested nested directories. Changed it to a single invalid name and reran. All five checks passed with `python3 -B -m unittest discover -s tools/platform -p test_sync_login.py -v`. They include native macOS plist lint, argument parsing with unusual path characters, secret exclusion, unsupported arguments, wrong connections, missing verification records, links and overwrite refusal. No login service was installed, scheduled or started. A live desktop login, real OS credential prompts and a Linux systemd run remain unverified.
