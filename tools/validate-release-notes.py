"""Fail release preparation before an unfinished or mismatched note is published."""
import argparse
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SECTIONS = ("Highlights", "Fixes", "Known Issues", "Upgrade Notes")
PLACEHOLDERS = re.compile(r"\{\{[^}]*\}\}|\b(?:TODO|TBD|FIXME)\b|summarize the biggest|list the important|document any other|call out any|replace this|fill (?:this|in)|insert .* here", re.I)


def validate(version: str, path: Path) -> str:
    version = version.removeprefix("v")
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:\.\d+)?", version):
        raise ValueError("Release version must have three or four numeric components.")
    if "template" in path.name.lower():
        raise ValueError("A release-notes template cannot be published.")
    text = path.read_text(encoding="utf-8-sig").strip()
    return validate_text(version, text)


def validate_runtime(version: str, path: Path) -> str:
    if not re.fullmatch(r"\d+\.\d+\.\d+-openstudio\.\d+", version):
        raise ValueError("Runtime version must identify an immutable OpenStudio FFmpeg build.")
    if "template" in path.name.lower():
        raise ValueError("A release-notes template cannot be published.")
    return validate_text(f"FFmpeg {version}", path.read_text(encoding="utf-8-sig"))


def validate_text(version: str, text: str) -> str:
    version = version.removeprefix("v")
    text = text.strip()
    if not text or text.splitlines()[0] != f"# OpenStudio {version}":
        raise ValueError("Release-note title must match the exact release version.")
    if PLACEHOLDERS.search(text):
        raise ValueError("Release notes contain unfinished template text.")
    if re.search(r"^development preview\b|\bno application tag or public distribution\b", text, re.I | re.M):
        raise ValueError("Release notes still identify an unpublished development preview.")
    # Bind each body to its exact level-two heading. A subheading or a line
    # ending in "## Highlights" must not supply prose for an empty section.
    parts = re.split(r"^## (.+)$", text, flags=re.M)
    headings, bodies = parts[1::2], parts[2::2]
    for section in SECTIONS:
        if headings.count(section) != 1:
            raise ValueError(f"Exactly one '{section}' section is required.")
        body = bodies[headings.index(section)].strip()
        if len(body) < 35 or not re.search(r"^- .{20,}", body, re.M):
            raise ValueError(f"'{section}' needs a concrete user-facing explanation.")
    if not re.search(r"https://github\.com/[^\s)]+/(?:compare|commit|pull)/[\w.-]+", text):
        raise ValueError("Include a source comparison, commit or pull-request link for this release.")
    return text + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    identity = parser.add_mutually_exclusive_group(required=True)
    identity.add_argument("--version")
    identity.add_argument("--runtime-version")
    parser.add_argument("--notes-file", default="")
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    version = args.runtime_version if args.runtime_version is not None else args.version.removeprefix("v")
    if not version or (args.version and not re.fullmatch(r"\d+\.\d+\.\d+(?:\.\d+)?", version)):
        parser.error("Invalid release version")
    default_name = f"ffmpeg-runtime-{version}" if args.runtime_version else version
    path = (ROOT / (args.notes_file or f"docs/releases/{default_name}.md")).resolve()
    try:
        relative = path.relative_to(ROOT).as_posix()
        if "\n" in relative or "\r" in relative:
            raise ValueError("Invalid release-note path.")
        (validate_runtime if args.runtime_version else validate)(version, path)
        if args.github_output:
            with args.github_output.open("a", encoding="utf-8") as output:
                output.write(f"notes_file={relative}\n")
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(f"Release notes validated: {relative}")


if __name__ == "__main__":
    main()
