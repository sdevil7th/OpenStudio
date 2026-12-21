"""Validate an AI component release before any runtime build or publication."""

import argparse
from pathlib import Path
import re
import runpy

if __package__:
    from .release_publication import validate_publication_identity
else:
    from release_publication import validate_publication_identity


ROOT = Path(__file__).resolve().parents[1]
validate_notes = runpy.run_path(str(ROOT / "tools/validate-release-notes.py"))["validate"]


def resolve_release(raw_version: str, git_ref: str, repository_root: Path = ROOT) -> dict[str, str]:
    match = re.fullmatch(r"(?:ai-runtime-v|v)?([0-9]+\.[0-9]+\.[0-9]+)", raw_version)
    if match is None:
        raise ValueError("AI runtime version must have three numeric components, optionally prefixed by v or ai-runtime-v.")
    version = ".".join(str(int(part)) for part in match[1].split("."))
    tag = f"ai-runtime-v{version}"
    if "\n" in git_ref or "\r" in git_ref:
        raise ValueError("Invalid Git ref.")
    if git_ref.startswith("refs/tags/"):
        if git_ref != f"refs/tags/{tag}":
            raise ValueError("The selected tag must exactly match the normalized AI runtime version; application tags cannot publish runtimes.")
    elif not git_ref.startswith("refs/heads/") or git_ref == "refs/heads/":
        raise ValueError("AI runtime releases require a branch checkout or the matching AI runtime tag.")
    relative_notes = f"docs/releases/ai-runtime-{version}.md"
    root = repository_root.resolve()
    notes = (root / relative_notes).resolve()
    notes.relative_to(root)
    validate_notes(version, notes)
    return {"version": version, "runtime_tag": tag, "notes_file": relative_notes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--git-ref", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    try:
        release = resolve_release(args.version, args.git_ref, ROOT)
        validate_publication_identity(args.repository, release["runtime_tag"], args.source_sha, ROOT)
        if args.github_output:
            # Values are derived from numeric components and a fixed path, so
            # user input cannot inject another Actions output or shell command.
            with args.github_output.open("a", encoding="utf-8", newline="\n") as output:
                for name, value in release.items():
                    output.write(f"{name}={value}\n")
    except (OSError, ValueError, IndexError) as error:
        parser.error(str(error))
    print(f"AI runtime release validated: {release['runtime_tag']} ({release['notes_file']})")


if __name__ == "__main__":
    main()
