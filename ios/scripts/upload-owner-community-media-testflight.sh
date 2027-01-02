#!/usr/bin/env bash
set -euo pipefail
umask 077
# Only the exact authorized owner-only community media candidate tag can invoke this upload.
test "${GITHUB_REF:-}" = "refs/tags/giver-owner-v1.0-rc15-community-media"
test "${GITHUB_REPOSITORY:-}" = "wreil76-ship-it/Northline"
: "${GIVER_TESTFLIGHT_AUTH:?Configure the protected TestFlight environment secret first.}"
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
    # Permit either Apple Distribution or iOS Distribution, selected by the
    # exact imported certificate fingerprint provided in the protected payload.
    fingerprint = a["certificate_sha1"].upper()
    if not re.fullmatch(r"[0-9A-F]{40}", fingerprint):
        raise ValueError()
    (directory / "certificate_sha1").write_text(fingerprint)
    with (directory / "ExportOptions.plist").open("wb") as f:
        plistlib.dump({
            "method": "app-store-connect",
            "destination": "upload",
            "signingStyle": "manual",
            "signingCertificate": fingerprint,
            "provisioningProfiles": {"ca.joingiver.app": a["profile_uuid"]},
            "teamID": a["team_id"],
            "testFlightInternalTestingOnly": True,
            "manageAppVersionAndBuildNumber": False,
        }, f)
except (KeyError, ValueError, TypeError, AttributeError):
    raise SystemExit("Invalid TestFlight signing configuration.")
PY
unset GIVER_TESTFLIGHT_AUTH AUTH_DIR
team_id="$(cat "$work/team_id")"
profile_uuid="$(cat "$work/profile_uuid")"
certificate_sha1="$(cat "$work/certificate_sha1")"
keychain_password="$(openssl rand -hex 24)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 1800 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$work/certificate.p12" -P "$(cat "$work/certificate_password")" -A -t cert -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
security find-identity -v -p codesigning "$keychain" > "$work/identities.txt"
awk -v hash="$certificate_sha1" '$2 == hash { found=1 } END { exit !found }' "$work/identities.txt" || { echo "Expected signing identity is unavailable."; exit 1; }
security cms -D -i "$work/profile.mobileprovision" > "$work/profile.plist"
test "$( /usr/libexec/PlistBuddy -c 'Print :UUID' "$work/profile.plist" )" = "$profile_uuid"
test "$( /usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$work/profile.plist" )" = "$team_id.ca.joingiver.app"
test "$( /usr/libexec/PlistBuddy -c 'Print :Entitlements:aps-environment' "$work/profile.plist" )" = production
# Verify the supplied cert is actually authorized by the distribution profile.
python3 - "$work/profile.plist" "$certificate_sha1" <<'PY'
import datetime, hashlib, plistlib, sys
with open(sys.argv[1], "rb") as f:
    p = plistlib.load(f)
expiry = p["ExpirationDate"]
now = datetime.datetime.now(expiry.tzinfo) if expiry.tzinfo else datetime.datetime.utcnow()
if expiry <= now or p.get("ProvisionedDevices") or p.get("ProvisionsAllDevices") or p["Entitlements"].get("get-task-allow") is not False:
    raise SystemExit("Expected a current App Store distribution provisioning profile.")
if not any(hashlib.sha1(cert).hexdigest().upper() == sys.argv[2] for cert in p["DeveloperCertificates"]):
    raise SystemExit("Profile does not authorize the selected signing certificate.")
PY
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
test "$( /usr/libexec/PlistBuddy -c 'Print :testFlightInternalTestingOnly' "$work/ExportOptions.plist" )" = true
test "$( /usr/libexec/PlistBuddy -c 'Print :method' "$work/ExportOptions.plist" )" = app-store-connect
test "$( /usr/libexec/PlistBuddy -c 'Print :destination' "$work/ExportOptions.plist" )" = upload
test "$( /usr/libexec/PlistBuddy -c 'Print :manageAppVersionAndBuildNumber' "$work/ExportOptions.plist" )" = false
grep -Fq 'testFlightInternalTestingOnly' "$work/xcode-help.txt" || {
  echo "Xcode does not advertise the TestFlight distribution option; no upload attempted."
  exit 1
}
xcodebuild -project ios/Giver.xcodeproj -scheme Giver -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Giver.xcarchive" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$certificate_sha1" PROVISIONING_PROFILE_SPECIFIER="$profile_uuid" \
  DEVELOPMENT_TEAM="$team_id" CURRENT_PROJECT_VERSION="100.18.4" \
  archive
app="$work/Giver.xcarchive/Products/Applications/Giver.app"
# Fail closed if the archive does not target the approved app, version and build.
test "$( /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist" )" = "ca.joingiver.app"
test "$( /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist" )" = "1.0"
test "$( /usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist" )" = "100.18.4"
python3 - "$app/Info.plist" <<'PY'
import plistlib, sys
with open(sys.argv[1], "rb") as f:
    p = plistlib.load(f)
    assert set(p["UIDeviceFamily"]) == {1, 2}, "Expected universal iPhone and iPad app"
    assert p["MinimumOSVersion"] == "17.0"
    expected = {"UIInterfaceOrientationPortrait","UIInterfaceOrientationPortraitUpsideDown","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"}
    assert set(p["UISupportedInterfaceOrientations~ipad"]) == expected
    assert not p.get("UIRequiresFullScreen",False), "No compatibility-only iPad mode"
PY
codesign --verify --strict "$app"
test -f "$app/PrivacyInfo.xcprivacy"
/usr/bin/plutil -lint "$app/PrivacyInfo.xcprivacy"
/usr/libexec/PlistBuddy -c "Print :NSPrivacyAccessedAPITypes" "$app/PrivacyInfo.xcprivacy" | grep -F CA92.1
/usr/libexec/PlistBuddy -c "Print :NSPrivacyAccessedAPITypes" "$app/PrivacyInfo.xcprivacy" | grep -F C617.1
codesign -d --extract-certificates="$work/archive-cert-" "$app" 2>/dev/null
test "$(openssl dgst -sha1 -r "$work/archive-cert-0" | awk '{print toupper($1)}')" = "$certificate_sha1"
codesign -d --entitlements :- "$app" > "$work/signed-entitlements.plist" 2>/dev/null
test "$( /usr/libexec/PlistBuddy -c 'Print :aps-environment' "$work/signed-entitlements.plist" )" = production
test "$( /usr/libexec/PlistBuddy -c 'Print :application-identifier' "$work/signed-entitlements.plist" )" = "$team_id.ca.joingiver.app"
test "$( /usr/libexec/PlistBuddy -c 'Print :get-task-allow' "$work/signed-entitlements.plist" )" = false
security cms -D -i "$app/embedded.mobileprovision" > "$work/embedded-profile.plist"
test "$( /usr/libexec/PlistBuddy -c 'Print :UUID' "$work/embedded-profile.plist" )" = "$profile_uuid"
test "$( /usr/libexec/PlistBuddy -c 'Print :Entitlements:aps-environment' "$work/embedded-profile.plist" )" = production
xcodebuild -exportArchive -archivePath "$work/Giver.xcarchive" \
  -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export" "${auth[@]}"
