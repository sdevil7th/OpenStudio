#!/usr/bin/env bash
set -euo pipefail

APP_PATH="${1:-}"
VERSION="${2:-}"
OUTPUT_DIR="${3:-dist/macos}"
NOTES_FILE="${4:-}"

if [[ -z "$APP_PATH" || -z "$VERSION" ]]; then
  echo "Usage: $0 <path-to-OpenStudio.app> <version> [output-dir] [notes-file]" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
python3 "$SCRIPT_DIR/validate-release-notes.py" --version "$VERSION" --notes-file "$NOTES_FILE"

if [[ ! -d "$APP_PATH" ]]; then
  echo "App bundle not found: $APP_PATH" >&2
  exit 1
fi

mkdir -p "$OUTPUT_DIR"

# macOS mktemp without a template can ignore the caller's TMPDIR.
STAGING_DIR="$(mktemp -d "${TMPDIR:-/tmp}/openstudio-package.XXXXXXXX")"
trap 'rm -rf "$STAGING_DIR"' EXIT

APP_NAME="$(basename "$APP_PATH")"
STAGED_APP="$STAGING_DIR/$APP_NAME"
DMG_PATH="$OUTPUT_DIR/OpenStudio-macOS.dmg"
ENTITLEMENTS_PATH="${MACOS_ENTITLEMENTS_PATH:-$ROOT_DIR/packaging/macos/OpenStudio.entitlements}"

# The no-certificate release must preserve the same bundle integrity and
# audio/plug-in entitlements as the ad-hoc candidate exercised by Verify.
SIGNING_KIND="${MACOS_CODESIGN_KIND:-}"
if [[ -z "$SIGNING_KIND" ]]; then
  if [[ -n "${MACOS_CODESIGN_IDENTITY:-}" ]]; then
    SIGNING_KIND=developer-id
  else
    SIGNING_KIND=ad-hoc
  fi
fi
case "$SIGNING_KIND" in
  developer-id) TIMESTAMP_OPTION="--timestamp" ;;
  self-signed) TIMESTAMP_OPTION="--timestamp=none" ;;
  ad-hoc)
    TIMESTAMP_OPTION="--timestamp=none"
    if [[ -n "${MACOS_CODESIGN_IDENTITY:-}" && "$MACOS_CODESIGN_IDENTITY" != "-" ]]; then
      echo "Ad-hoc candidate signing cannot use a certificate identity." >&2
      exit 1
    fi
    MACOS_CODESIGN_IDENTITY="-"
    ;;
  *) echo "MACOS_CODESIGN_KIND must be developer-id, self-signed or ad-hoc." >&2; exit 1 ;;
esac
if [[ "$SIGNING_KIND" != "ad-hoc" && ( -z "${MACOS_CODESIGN_IDENTITY:-}" || "$MACOS_CODESIGN_IDENTITY" == "-" ) ]]; then
  echo "$SIGNING_KIND mode requires a certificate identity." >&2
  exit 1
fi

NOTARY_CREDENTIAL_COUNT=0
[[ -n "${APPLE_ID:-}" ]] && NOTARY_CREDENTIAL_COUNT=$((NOTARY_CREDENTIAL_COUNT + 1))
[[ -n "${APPLE_TEAM_ID:-}" ]] && NOTARY_CREDENTIAL_COUNT=$((NOTARY_CREDENTIAL_COUNT + 1))
[[ -n "${APPLE_APP_PASSWORD:-}" ]] && NOTARY_CREDENTIAL_COUNT=$((NOTARY_CREDENTIAL_COUNT + 1))

if [[ "$NOTARY_CREDENTIAL_COUNT" -ne 0 && "$NOTARY_CREDENTIAL_COUNT" -ne 3 ]]; then
  echo "Notarization requires APPLE_ID, APPLE_TEAM_ID, and APPLE_APP_PASSWORD together." >&2
  exit 1
fi

if [[ "$NOTARY_CREDENTIAL_COUNT" -eq 3 && "$SIGNING_KIND" != "developer-id" ]]; then
  echo "Only Developer ID builds can be notarized." >&2
  exit 1
fi

# An identity can be specified by fingerprint, so its display name alone
# cannot establish the certificate class. Check the actual signed code using
# Apple's Developer ID Application requirement (TN3127).
if [[ "$SIGNING_KIND" == "developer-id" ]]; then
  case "$MACOS_CODESIGN_IDENTITY" in
    "Apple Development:"*|"Mac Developer:"*|"Apple Distribution:"*|"Developer ID Installer:"*)
      echo "Mac distribution requires Developer ID Application. A development, App Store or installer certificate cannot replace it." >&2
      exit 1 ;;
  esac
  DEVELOPER_REQUIREMENT='=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
  if [[ -n "${APPLE_TEAM_ID:-}" ]]; then
    if [[ ! "$APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]; then
      echo "Expected a ten-character Apple team ID." >&2
      exit 1
    fi
    DEVELOPER_REQUIREMENT+=" and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\""
  fi
fi

verify_distribution_identity() {
  if [[ "$SIGNING_KIND" == "developer-id" ]]; then
    codesign --verify --strict --all-architectures -R "$DEVELOPER_REQUIREMENT" "$1" || {
      echo "Expected a Developer ID Application signature for the selected team on $(basename "$1")." >&2
      exit 1
    }
  fi
}

ditto "$APP_PATH" "$STAGED_APP"
if [[ ! -x "$STAGED_APP/Contents/Helpers/OpenStudioUpdateInstaller" ]]; then
  echo "The app is missing its executable update helper. Rebuild before packaging." >&2
  exit 1
fi
python3 "$SCRIPT_DIR/validate-support-tool.py" --bundle "$STAGED_APP" --version "$VERSION"
python3 "$SCRIPT_DIR/release_build_policy.py" --bundle "$STAGED_APP" --version "$VERSION"
SUPPORT_SHORTCUT="$(dirname "$APP_PATH")/OpenStudio Support.app"
if [[ ! -d "$SUPPORT_SHORTCUT" ]]; then
  echo "Missing separate Finder support launcher; assemble/stage the support package first." >&2
  exit 1
fi
ditto "$SUPPORT_SHORTCUT" "$STAGING_DIR/OpenStudio Support.app"
python3 "$SCRIPT_DIR/validate-support-tool.py" --bundle "$STAGING_DIR/OpenStudio Support.app" --version "$VERSION"
# Some lipo versions parse a second architecture as another input file.
for arch in arm64 x86_64; do
  lipo "$STAGED_APP/Contents/MacOS/OpenStudio" -verify_arch "$arch"
  lipo "$STAGED_APP/Contents/Helpers/OpenStudioSupport.app/Contents/MacOS/OpenStudioSupport" -verify_arch "$arch"
  lipo "$STAGING_DIR/OpenStudio Support.app/Contents/MacOS/OpenStudioSupport" -verify_arch "$arch"
  lipo "$STAGING_DIR/OpenStudio Support.app/Contents/Helpers/$arch/OpenStudioSupport.app/Contents/MacOS/OpenStudioSupport" -verify_arch "$arch"
done
ln -s /Applications "$STAGING_DIR/Applications"
if [[ "$NOTARY_CREDENTIAL_COUNT" -eq 0 ]]; then
  cp "$ROOT_DIR/packaging/macos/Start Here.txt" "$STAGING_DIR/Start Here.txt"
fi

if [[ ! -s "$ENTITLEMENTS_PATH" ]]; then
  echo "Missing macOS entitlements file: $ENTITLEMENTS_PATH" >&2
  exit 1
fi
# Sign the outer app explicitly.  Do not use --deep while signing: any future
# nested code must be signed deliberately in its own designated-code slot,
# and the strict deep verification below will fail closed if it is missed.
SUPPORT_SIGN_OPTIONS=(--identity "$MACOS_CODESIGN_IDENTITY")
[[ "$SIGNING_KIND" == "developer-id" ]] || SUPPORT_SIGN_OPTIONS+=(--no-timestamp)
codesign --force "$TIMESTAMP_OPTION" --options runtime --sign "$MACOS_CODESIGN_IDENTITY" "$STAGED_APP/Contents/Helpers/OpenStudioUpdateInstaller"
verify_distribution_identity "$STAGED_APP/Contents/Helpers/OpenStudioUpdateInstaller"
python3 "$SCRIPT_DIR/sign-macos-support.py" "$STAGED_APP/Contents/Helpers/OpenStudioSupport.app" "${SUPPORT_SIGN_OPTIONS[@]}"
python3 "$SCRIPT_DIR/sign-macos-support.py" "$STAGING_DIR/OpenStudio Support.app" "${SUPPORT_SIGN_OPTIONS[@]}"
codesign --force "$TIMESTAMP_OPTION" --options runtime --entitlements "$ENTITLEMENTS_PATH" --sign "$MACOS_CODESIGN_IDENTITY" "$STAGED_APP"
codesign --verify --deep --strict "$STAGED_APP"
verify_distribution_identity "$STAGED_APP"
verify_distribution_identity "$STAGED_APP/Contents/Helpers/OpenStudioSupport.app"
verify_distribution_identity "$STAGING_DIR/OpenStudio Support.app"

hdiutil create \
  -volname "OpenStudio ${VERSION}" \
  -srcfolder "$STAGING_DIR" \
  -ov \
  -format UDZO \
  "$DMG_PATH"

codesign --force "$TIMESTAMP_OPTION" --sign "$MACOS_CODESIGN_IDENTITY" "$DMG_PATH"
codesign --verify "$DMG_PATH"
verify_distribution_identity "$DMG_PATH"

if [[ "$NOTARY_CREDENTIAL_COUNT" -eq 3 ]]; then
  xcrun notarytool submit "$DMG_PATH" \
    --apple-id "$APPLE_ID" \
    --team-id "$APPLE_TEAM_ID" \
    --password "$APPLE_APP_PASSWORD" \
    --wait

  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
  codesign --verify --strict "$DMG_PATH"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG_PATH"
else
  echo "The DMG uses $SIGNING_KIND signing without notarization. Gatekeeper may warn or block first launch." >&2
fi

# Preserve evidence of the actual identity rather than inferring it from inputs.
codesign -d --verbose=4 --requirements - "$STAGED_APP" > "$OUTPUT_DIR/OpenStudio-macOS.signing.txt" 2>&1
if [[ "$SIGNING_KIND" == "self-signed" ]]; then
  echo "Self-signing is an identity-continuity experiment, not Gatekeeper acceptance. Reuse the same release key; never ask users to trust a root certificate." >&2
fi
if [[ "$SIGNING_KIND" == "ad-hoc" ]]; then
  echo "Ad-hoc signing verifies integrity only. It provides no trusted publisher identity or Gatekeeper approval." >&2
fi
echo "Created macOS DMG at $DMG_PATH"
