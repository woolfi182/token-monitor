"""Fail the build if signing grants anything beyond the local reader policy."""
import plistlib
import sys

with open(sys.argv[1], "rb") as source:
    actual = plistlib.load(source)
expected = {
    "com.apple.security.app-sandbox": True,
    "com.apple.security.files.user-selected.read-only": True,
}
if actual != expected:
    raise SystemExit("Unexpected signed entitlements; refusing this build")
print("Verified sandbox and read-only folder selection; no network entitlements")
