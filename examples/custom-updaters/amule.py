#!/usr/bin/python3
"""Example adapter for an existing update-amule script. Review before installing."""
import json
import os
import re
import subprocess
import sys

UPDATER = "/usr/local/bin/update-amule"


def check():
    result = subprocess.run([UPDATER, "--check"], capture_output=True, text=True,
                            timeout=25, check=True)
    current = re.search(r"^aMule instalado: (.+)$", result.stdout, re.M)
    latest = re.search(r"^Última versión estable: (.+)$", result.stdout, re.M)
    if not current or not latest:
        raise ValueError("Unrecognized update-amule output")
    current, latest = current.group(1).strip(), latest.group(1).strip()
    if "Actualización disponible:" in result.stdout:
        status = "pending"
    elif "aMule ya está actualizado." in result.stdout or "La versión instalada es más reciente." in result.stdout:
        status, latest = "current", current
    else:
        raise ValueError("Unrecognized update-amule status")
    return {"id": "amule", "name": "aMule", "currentVersion": current,
            "newVersion": latest, "status": status}


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        try:
            update = check()
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            update = {"id": "amule", "name": "aMule", "status": "unknown", "reason": str(error)[:128]}
        print(json.dumps({"schema": 1, "updates": [update]}))
    elif sys.argv[1:] == ["--apply", "amule"]:
        os.execv(UPDATER, [UPDATER])
    else:
        sys.exit("Usage: hive-update --check | --apply amule")
