"""Check an unreleased version against the versioning standard (A.B.C.D).

check_version.py <manifest.json | config.yaml> [changelog]
"""

import re
import subprocess
import sys
from pathlib import Path


def parse(version):
    parts = [int(part) for part in version.split(".")]
    return tuple(parts + [0] * (4 - len(parts)))


def check(version, released, changelog):
    """Return what is wrong, or None."""
    if parse(version) in released:
        return None
    if not re.fullmatch(r"\d+(\.\d+){3}", version):
        return f"{version} must have four numbers, A.B.C.D"
    section = re.search(
        r"^## \[?([\d.]+)\]?.*?$(.*?)(?=^## |\Z)", changelog, re.M | re.S
    )
    if not section or section[1] != version:
        return f"the top section of the changelog must be {version}"
    if not released:
        return None
    previous = max(released)
    steps = [previous[:i] + (previous[i] + 1,) + (0,) * (3 - i) for i in range(4)]
    if parse(version) not in steps:
        allowed = ", ".join(".".join(map(str, step)) for step in reversed(steps))
        return f"{version} is not one step after the latest tag, use one of: {allowed}"
    level = steps.index(parse(version))
    headings = {h.lower() for h in re.findall(r"^### (\w+)", section[2], re.M)}
    if headings & {"breaking", "removed"} and level > (0 if previous[0] else 1):
        return "a Breaking or Removed section needs a higher step"
    if headings & {"added", "changed"} and level > 2:
        return "an Added or Changed section needs at least the third number"
    return None


def main():
    source = Path(sys.argv[1]).read_text()
    changelog = Path(
        sys.argv[2] if len(sys.argv) > 2 else "docs/CHANGELOG.md"
    ).read_text()
    version = re.search(r"^\s*\"?version\"?\s*:\s*\"?([\d.]+)", source, re.M)[1]
    tags = subprocess.check_output(["git", "tag", "--list", "v*"], text=True).split()
    released = {parse(t[1:]) for t in tags if re.fullmatch(r"v\d+(\.\d+){2,3}", t)}
    if error := check(version, released, changelog):
        sys.exit(f"Version check failed: {error}")
    print(f"Version {version} is fine")


if __name__ == "__main__":
    main()
