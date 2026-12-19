#!/usr/bin/python3
"""Example for the existing Frigate updater. Review its OS upgrade behavior first."""
import json
import os
import re
import subprocess
import sys
import urllib.request

UPDATER = "/usr/bin/update"


def check():
    image = subprocess.run(
        ["docker", "inspect", "frigate", "--format", "{{.Config.Image}}"],
        capture_output=True, text=True, timeout=5, check=True).stdout.strip()
    match = re.fullmatch(r"ghcr\.io/blakeblackshear/frigate:(\d+\.\d+\.\d+)-tensorrt", image)
    if not match:
        raise ValueError("Unsupported Frigate image tag")
    current = match.group(1)
    request = urllib.request.Request(
        "https://api.github.com/repos/blakeblackshear/frigate/releases/latest",
        headers={"User-Agent": "Proxmox-Hive", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(request, timeout=12) as response:
        release = json.loads(response.read(65537))
    latest = re.fullmatch(r"v?(\d+\.\d+\.\d+)", release.get("tag_name", ""))
    if not latest or release.get("prerelease") or release.get("draft"):
        raise ValueError("Unsupported Frigate release")
    latest = latest.group(1)
    newer = tuple(map(int, latest.split("."))) > tuple(map(int, current.split(".")))
    return {"id": "frigate", "name": "Frigate", "currentVersion": current,
            "newVersion": latest if newer else current, "status": "pending" if newer else "current",
            "releaseNotes": {"type": "github", "repo": "blakeblackshear/frigate", "tagPrefix": "v"}}


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        try:
            update = check()
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            update = {"id": "frigate", "name": "Frigate", "status": "unknown", "reason": str(error)[:128]}
        print(json.dumps({"schema": 1, "updates": [update]}))
    elif sys.argv[1:] == ["--apply", "frigate"]:
        os.execv(UPDATER, [UPDATER])
    else:
        sys.exit("Usage: hive-update --check | --apply frigate")
