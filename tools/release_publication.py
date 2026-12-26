"""Check the release tag, its source commit and publication state without publishing."""

import argparse
import json
from pathlib import Path
import re
import subprocess


ROOT = Path(__file__).resolve().parents[1]
APP_VERSION = r"[0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?"


def application_version(raw_version: str, git_ref: str) -> str:
    # The app tag and notes keep zero padding, e.g. v0.1.09.
    version = raw_version.removeprefix("v")
    if not re.fullmatch(APP_VERSION, version):
        raise ValueError("Invalid application release version.")
    if git_ref != f"refs/tags/v{version}" and not re.fullmatch(r"refs/heads/[^\r\n]+", git_ref):
        raise ValueError("Select a branch or the exact application tag matching the requested version.")
    return version


def validate_tag_source(tag: str, source_sha: str, remote_refs: str) -> None:
    """Compare lightweight or peeled annotated tags with the checked-out commit."""
    if not re.fullmatch(r"[0-9a-fA-F]{40}", source_sha):
        raise ValueError("The release source must be a full Git commit SHA.")
    base = f"refs/tags/{tag}"
    refs = {}
    for row in remote_refs.splitlines():
        parts = row.split()
        if (len(parts) != 2 or not re.fullmatch(r"[0-9a-fA-F]{40}", parts[0])
                or parts[1] not in (base, base + "^{}") or parts[1] in refs):
            raise ValueError("Cannot establish the remote tag identity.")
        refs[parts[1]] = parts[0].lower()
    if base + "^{}" in refs and base not in refs:
        raise ValueError("The remote annotated tag has no matching tag reference.")
    if refs and refs.get(base + "^{}", refs[base]) != source_sha.lower():
        raise ValueError("The existing tag points to a different source commit. Use a new version.")


def validate_release_response(returncode: int, response: str, tag: str) -> None:
    """Only an explicit REST 404 or an unpublished draft can proceed."""
    response = response.replace("\r\n", "\n")
    headers, separator, body = response.partition("\n\n")
    status = re.fullmatch(r"HTTP/\S+ ([0-9]{3})(?: .*)?", headers.split("\n", 1)[0])
    if not separator or status is None:
        raise ValueError("Cannot verify whether the release is already published.")
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, TypeError) as error:
        raise ValueError("GitHub returned an invalid release response.") from error
    if not isinstance(payload, dict):
        raise ValueError("GitHub returned an invalid release response.")
    if status[1] == "404" and returncode == 1 and payload.get("message") == "Not Found":
        return
    if status[1] != "200" or returncode != 0:
        raise ValueError("GitHub release lookup failed. Check authentication and network access.")
    if payload.get("tag_name") != tag or not isinstance(payload.get("draft"), bool):
        raise ValueError("GitHub returned an unexpected release identity.")
    if payload["draft"] and payload.get("published_at") is None:
        return
    raise ValueError("This release is already published. Use a new version.")


def validate_publication_identity(repository: str, tag: str, source_sha: str, repository_root: Path = ROOT,
                                  *, require_tag: bool = False) -> None:
    if (not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
            or not re.fullmatch(rf"v{APP_VERSION}|ai-runtime-v[0-9]+\.[0-9]+\.[0-9]+", tag)):
        raise ValueError("Invalid repository or release tag for publication lookup.")
    validate_tag_source(tag, source_sha, "")
    try:
        remote = subprocess.run(
            ["git", "ls-remote", "origin", f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"],
            cwd=repository_root, capture_output=True, text=True, timeout=60,
        )
        if remote.returncode != 0:
            raise ValueError("Cannot read the remote release tag.")
        if require_tag and not remote.stdout:
            raise ValueError("The selected release tag no longer exists.")
        validate_tag_source(tag, source_sha, remote.stdout)
        response = subprocess.run(
            ["gh", "api", "--hostname", "github.com", "--method", "GET", "--include",
             f"repos/{repository}/releases/tags/{tag}"],
            cwd=repository_root, capture_output=True, text=True, timeout=60,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError("Cannot complete the read-only publication checks.") from error
    validate_release_response(response.returncode, response.stdout, tag)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--git-ref", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    try:
        version = application_version(args.version, args.git_ref)
        tag = f"v{version}"
        validate_publication_identity(args.repository, tag, args.source_sha,
                                      require_tag=args.git_ref.startswith("refs/tags/"))
        if args.github_output:
            with args.github_output.open("a", encoding="utf-8", newline="\n") as output:
                output.write(f"version={version}\ntag={tag}\nsource_sha={args.source_sha}\n")
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f"Application release verified for {tag} at {args.source_sha}")


if __name__ == "__main__":
    main()
