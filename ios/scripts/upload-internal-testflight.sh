#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${GIVER_TESTFLIGHT_AUTH:?Configure the protected TestFlight environment secret first.}"
: "${GITHUB_RUN_NUMBER:?Missing GitHub Actions run number.}"
: "${GITHUB_RUN_ATTEMPT:?Missing GitHub Actions run attempt.}"
: "${RUNNER_TEMP:?Missing runner temporary directory.}"

work="$(mktemp -d "$RUNNER_TEMP/giver-testflight.XXXXXX")"
trap 'rm -rf "$work"' EXIT
export AUTH_DIR="$work"
python3 - <<'PY'
import json, os, plistlib, re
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
    with (directory / "ExportOptions.plist").open("wb") as f:
        plistlib.dump({
            "method": "app-store-connect",
            "destination": "upload",
            "signingStyle": "automatic",
            "teamID": a["team_id"],
            "testFlightInternalTestingOnly": True,
            "manageAppVersionAndBuildNumber": False,
        }, f)
except (KeyError, ValueError, TypeError, AttributeError):
    raise SystemExit("Invalid TestFlight signing configuration.")
PY
unset GIVER_TESTFLIGHT_AUTH AUTH_DIR
team_id="$(cat "$work/team_id")"
auth=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$work/auth.p8"
  -authenticationKeyID "$(cat "$work/key_id")"
  -authenticationKeyIssuerID "$(cat "$work/issuer_id")"
)
xcodebuild -help >"$work/xcode-help.txt" 2>&1
grep -Fq 'testFlightInternalTestingOnly' "$work/xcode-help.txt" || {
  echo "Xcode does not advertise internal-only distribution; no upload attempted."
  exit 1
}
xcodebuild -project ios/Giver.xcodeproj -scheme Giver -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Giver.xcarchive" "${auth[@]}" \
  DEVELOPMENT_TEAM="$team_id" CURRENT_PROJECT_VERSION="$GITHUB_RUN_NUMBER.$GITHUB_RUN_ATTEMPT" \
  archive
xcodebuild -exportArchive -archivePath "$work/Giver.xcarchive" \
  -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export" "${auth[@]}"
