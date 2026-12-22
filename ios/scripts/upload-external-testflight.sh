#!/usr/bin/env bash
set -euo pipefail
umask 077
# Only the approved exact external candidate tag can invoke this upload.
test "${GITHUB_REF:-}" = "refs/tags/giver-external-v0.1.0-beta3"
: "${GIVER_TESTFLIGHT_AUTH:?Configure the protected TestFlight environment secret first.}"
: "${GITHUB_RUN_NUMBER:?Missing GitHub Actions run number.}"
: "${GITHUB_RUN_ATTEMPT:?Missing GitHub Actions run attempt.}"
: "${RUNNER_TEMP:?Missing runner temporary directory.}"

work="$(mktemp -d "$RUNNER_TEMP/giver-testflight.XXXXXX")"
keychain="$work/signing.keychain-db"
profile_dest=""
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  if [ -n "$profile_dest" ]; then rm -f "$profile_dest"; fi
  rm -rf "$work"
}
trap cleanup EXIT
export AUTH_DIR="$work"
python3 - <<'PY'
import base64, json, os, plistlib, re
from pathlib import Path

try:
    a = json.loads(os.environ["GIVER_TESTFLIGHT_AUTH"])
    if not all(re.fullmatch(r"[A-Z0-9]{10}", a[k]) for k in ("team_id", "key_id")):
        raise ValueError()
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", a["issuer_id"]):
        raise ValueError()
    if not a["private_key"].strip().startswith("-----BEGIN PRIVATE KEY-----"):
        raise ValueError()
    directory = Path(os.environ["AUTH_DIR"])
    (directory / "auth.p8").write_text(a["private_key"].strip() + "\n")
    for name in ("team_id", "key_id", "issuer_id"):
        (directory / name).write_text(a[name])
    (directory / "certificate.p12").write_bytes(base64.b64decode(a["certificate_p12"], validate=True))
    (directory / "profile.mobileprovision").write_bytes(base64.b64decode(a["profile"], validate=True))
    (directory / "certificate_password").write_text(a["certificate_password"])
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", a["profile_uuid"]):
        raise ValueError()
    (directory / "profile_uuid").write_text(a["profile_uuid"])
    with (directory / "ExportOptions.plist").open("wb") as f:
        plistlib.dump({
            "method": "app-store-connect",
            "destination": "upload",
            "signingStyle": "manual",
            "signingCertificate": "Apple Distribution",
            "provisioningProfiles": {"ca.joingiver.app": a["profile_uuid"]},
            "teamID": a["team_id"],
            "testFlightInternalTestingOnly": False,
            "manageAppVersionAndBuildNumber": False,
        }, f)
except (KeyError, ValueError, TypeError, AttributeError):
    raise SystemExit("Invalid TestFlight signing configuration.")
PY
unset GIVER_TESTFLIGHT_AUTH AUTH_DIR
team_id="$(cat "$work/team_id")"
profile_uuid="$(cat "$work/profile_uuid")"
keychain_password="$(openssl rand -hex 24)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 1800 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$work/certificate.p12" -P "$(cat "$work/certificate_password")" -A -t cert -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
security find-identity -v -p codesigning "$keychain"
security cms -D -i "$work/profile.mobileprovision" > "$work/profile.plist"
test "$( /usr/libexec/PlistBuddy -c 'Print :UUID' "$work/profile.plist" )" = "$profile_uuid"
test "$( /usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$work/profile.plist" )" = "$team_id.ca.joingiver.app"
mkdir -p "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
profile_dest="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/$profile_uuid.mobileprovision"
cp "$work/profile.mobileprovision" "$profile_dest"
auth=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$work/auth.p8"
  -authenticationKeyID "$(cat "$work/key_id")"
  -authenticationKeyIssuerID "$(cat "$work/issuer_id")"
)
xcodebuild -help >"$work/xcode-help.txt" 2>&1
grep -Fq 'testFlightInternalTestingOnly' "$work/xcode-help.txt" || {
  echo "Xcode does not advertise the TestFlight distribution option; no upload attempted."
  exit 1
}
xcodebuild -project ios/Giver.xcodeproj -scheme Giver -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Giver.xcarchive" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Distribution" PROVISIONING_PROFILE_SPECIFIER="$profile_uuid" \
  DEVELOPMENT_TEAM="$team_id" CURRENT_PROJECT_VERSION="100.$GITHUB_RUN_NUMBER.$GITHUB_RUN_ATTEMPT" \
  archive
xcodebuild -exportArchive -archivePath "$work/Giver.xcarchive" \
  -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export" "${auth[@]}"
