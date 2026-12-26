"""Exercise the release workflow's Store dependency graph and safety gates."""

import ast
import contextlib
import fnmatch
import io
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

import yaml

from tools import release_publication as publication


ROOT = Path(__file__).resolve().parents[1]


def evaluate_condition(expression, values, cancelled=False):
    """Evaluate only the boolean/string operators used by these job gates."""
    expression = expression.strip()
    if expression.startswith("${{") and expression.endswith("}}"):
        expression = expression[3:-2].strip()
    expression = re.sub(
        r"startsWith\(([\w.-]+),\s*'([^']*)'\)",
        lambda match: str(values[match[1]].startswith(match[2])), expression,
    )
    expression = expression.replace("cancelled()", str(cancelled))
    expression = re.sub(
        r"\b(?:vars|github|needs)\.[\w.-]+",
        lambda match: repr(values[match[0]]), expression,
    )
    expression = expression.replace("&&", " and ").replace("||", " or ")
    expression = re.sub(r"!(?!=)", " not ", expression).strip()

    def evaluate(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, (str, bool)):
            return node.value
        if isinstance(node, ast.BoolOp):
            operands = [evaluate(value) for value in node.values]
            if isinstance(node.op, ast.And):
                return all(operands)
            if isinstance(node.op, ast.Or):
                return any(operands)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
            return not evaluate(node.operand)
        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            left, right = evaluate(node.left), evaluate(node.comparators[0])
            if isinstance(node.ops[0], ast.Eq):
                return left == right
            if isinstance(node.ops[0], ast.NotEq):
                return left != right
        raise AssertionError(f"Unsupported release gate expression: {ast.dump(node)}")

    return evaluate(ast.parse(f"({expression})", mode="eval").body)


class ApplicationReleaseIdentityTests(unittest.TestCase):
    def test_version_matches_only_an_application_tag_or_branch(self):
        for version in ("0.1.10", "0.1.09", "0.1.10.1"):
            for raw in (version, "v" + version):
                for ref in ("refs/heads/codex/release", "refs/tags/v" + version):
                    with self.subTest(raw=raw, ref=ref):
                        self.assertEqual(publication.application_version(raw, ref), version)
        for raw in ("vv0.1.10", "0.1.10-rc1", "0.1", "0.1.10\ntag=other", " 0.1.10", "０.１.１０"):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                publication.application_version(raw, "refs/heads/develop")
        for ref in ("refs/tags/v0.1.09", "refs/tags/0.1.10", "refs/tags/ai-runtime-v0.1.10",
                    "refs/heads/", "refs/pull/42/merge", "refs/heads/main\nother=tag"):
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                publication.application_version("0.1.10", ref)

    def test_branch_and_tag_dispatch_publish_one_identity_only_after_remote_checks(self):
        sha, other = "a" * 40, "b" * 40
        branch, tag = "refs/heads/develop", "refs/tags/v0.1.10"
        absent = subprocess.CompletedProcess([], 1, 'HTTP/2.0 404 Not Found\n\n{"message":"Not Found"}')
        published = subprocess.CompletedProcess([], 0, 'HTTP/2.0 200 OK\n\n{"tag_name":"v0.1.10","draft":false}')
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "actions-output"

            def check(ref, refs, response=absent):
                args = ["release_publication.py", "--version", "v0.1.10", "--git-ref", ref,
                        "--repository", "sdevil7th/OpenStudio", "--source-sha", sha, "--github-output", str(output)]
                with mock.patch("sys.argv", args), mock.patch.object(publication.subprocess, "run", side_effect=[
                    subprocess.CompletedProcess([], 0, refs), response,
                ]), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    publication.main()

            matching = f"{sha}\t{tag}\n"
            annotated = f"{other}\t{tag}\n{sha}\t{tag}^{{}}\n"
            moved = f"{other}\t{tag}\n"
            for ref, refs in ((branch, ""), (branch, matching), (tag, matching), (tag, annotated)):
                with self.subTest(ref=ref, refs=refs):
                    output.write_text("other=value\n")
                    check(ref, refs)
                    self.assertEqual(output.read_text(), f"other=value\nversion=0.1.10\ntag=v0.1.10\nsource_sha={sha}\n")
            for ref, refs, response in ((branch, moved, absent), (tag, moved, absent), (tag, "", absent),
                                        (branch, "", published), (tag, matching, published)):
                with self.subTest(ref=ref, refs=refs):
                    output.write_text("other=value\n")
                    with self.assertRaises(SystemExit):
                        check(ref, refs, response)
                    self.assertEqual(output.read_text(), "other=value\n")


class StoreReleaseWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = yaml.safe_load(
            (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
        )
        cls.jobs = cls.workflow["jobs"]

    def job_runs(self, name, results=None, enabled="true", ref="refs/tags/v0.1.04", cancelled=False, snap_enabled="false"):
        job = self.jobs[name]
        needs = job.get("needs", [])
        if isinstance(needs, str):
            needs = [needs]
        statuses = dict.fromkeys(needs, "success")
        statuses.update(results or {})
        expression = job.get("if", "True")
        # Actions' implicit success() also considers indirect dependencies.
        def ancestors(job_name):
            parents = self.jobs[job_name].get("needs", [])
            if isinstance(parents, str):
                parents = [parents]
            return set(parents).union(*(ancestors(parent) for parent in parents))

        if not re.search(r"\b(?:always|cancelled|failure|success)\(", expression):
            if cancelled or any(statuses.get(need, "success") != "success" for need in ancestors(name)):
                return False
        values = {
            "vars.OPENSTUDIO_STORE_ENABLED": enabled,
            "vars.OPENSTUDIO_SNAP_ENABLED": snap_enabled,
            "github.ref": ref,
            **{f"needs.{name}.result": status for name, status in statuses.items()},
        }
        return evaluate_condition(expression, values, cancelled)

    def test_tag_push_triggers_release_without_manual_dispatch(self):
        # PyYAML's YAML 1.1 loader recognizes the unquoted key `on` as True.
        triggers = self.workflow.get("on", self.workflow.get(True))
        patterns = triggers["push"]["tags"]
        for tag in ("v0.1.05", "v1.2.3", "v10.20.30"):
            with self.subTest(tag=tag):
                self.assertTrue(any(fnmatch.fnmatchcase(tag, pattern) for pattern in patterns))
        for tag in ("v-store-recovery-0.1.05-1", "ai-runtime-v0.0.16", "v-unreviewed-component"):
            with self.subTest(tag=tag):
                self.assertFalse(any(fnmatch.fnmatchcase(tag, pattern) for pattern in patterns))
        self.assertIn("workflow_dispatch", triggers)

    def test_builds_updater_publication_and_website_use_one_validated_source(self):
        gate = self.jobs["validate-release-notes"]
        self.assertEqual(gate["outputs"]["app_version"], "${{ steps.source.outputs.version }}")
        self.assertEqual(gate["outputs"]["tag"], "${{ steps.source.outputs.tag }}")
        self.assertEqual(gate["outputs"]["source_sha"], "${{ steps.source.outputs.source_sha }}")
        source = next(step for step in gate["steps"] if step.get("id") == "source")
        self.assertIn('--source-sha "$(git rev-parse HEAD)"', source["run"])
        self.assertIn('--github-output "$GITHUB_OUTPUT"', source["run"])
        for name in ("build-windows", "build-macos", "build-linux", "preflight-store", "submit-store", "publish"):
            with self.subTest(job=name):
                self.assertEqual(self.jobs[name]["env"]["VERSION"], "${{ needs.validate-release-notes.outputs.app_version }}")

        publish = self.jobs["publish"]
        tag = "${{ needs.validate-release-notes.outputs.tag }}"
        sha = "${{ needs.validate-release-notes.outputs.source_sha }}"
        self.assertEqual(publish["concurrency"], {"group": "app-publish-" + tag, "cancel-in-progress": False})
        steps = publish["steps"]
        metadata = next(step for step in steps if step.get("name") == "Generate checksums and updater metadata")
        self.assertEqual(metadata["env"]["APP_TAG"], tag)
        self.assertIn("$tag = $env:APP_TAG", metadata["run"])
        self.assertNotIn("github.ref_name", metadata["run"])
        index = next(i for i, step in enumerate(steps) if step.get("name") == "Publish GitHub release")
        recheck = steps[index - 1]
        self.assertEqual(recheck["env"]["SOURCE_SHA"], sha)
        self.assertIn('test "$(git rev-parse HEAD)" = "$SOURCE_SHA"', recheck["run"])
        for step in (source, recheck):
            self.assertIn('tools/release_publication.py --version "$VERSION"', step["run"])
            self.assertIn('--git-ref "$GITHUB_REF"', step["run"])
            self.assertNotIn("if", step)
            self.assertFalse(step.get("continue-on-error"))
        self.assertEqual(steps[index]["with"]["tag_name"], tag)
        self.assertEqual(steps[index]["with"]["target_commitish"], sha)
        self.assertEqual(publish["outputs"]["tag"], tag)
        dispatch = self.jobs["publish-website"]["steps"][-1]["with"]["client-payload"]
        self.assertEqual(json.loads(dispatch)["tag"], "${{ needs.publish.outputs.tag }}")

    def test_mac_release_checks_the_actual_dmg_and_preserves_the_free_route(self):
        mac = self.jobs["build-macos"]["steps"]
        gate = next(step for step in mac if step.get("name") == "Run packaged macOS native-window lifecycle release gate")
        self.assertFalse(gate.get("continue-on-error"))
        self.assertIn("::warning::", gate["run"])
        if os.name == "nt" or not shutil.which("bash"):
            return
        for trusted in ("false", "true"):
            command = 'python3() { printf "%s\\n" "$@"; }\n' + gate["run"]
            result = subprocess.run(["bash", "-eo", "pipefail", "-c", command], timeout=10,
                                    text=True, capture_output=True, check=True,
                                    env={**os.environ, "RUNNER_TEMP": "/test space", "VERSION": "0.1.10",
                                         "OPENSTUDIO_MACOS_PACKAGE_NOTARIZED": trusted})
            args = result.stdout.splitlines()
            self.assertIn("tools/test-macos-candidate.py", args)
            self.assertIn("dist/macos/OpenStudio-macOS.dmg", args)
            self.assertIn("/test space/macos-packaged-qualification", args)
            self.assertEqual("--require-notarization" in args, trusted == "true")
            self.assertEqual("::warning::" in result.stdout, trusted == "false")

    def test_missing_update_or_site_credentials_stop_before_build(self):
        steps = self.jobs["validate-release-notes"]["steps"]
        gate = next(step for step in steps if step.get("name") == "Check update and website configuration before building")
        self.assertEqual(gate["env"], {
            "HAS_UPDATER_KEY": "${{ secrets.OPENSTUDIO_UPDATE_SIGNING_SEED != '' }}",
            "HAS_SITE_TOKEN": "${{ secrets.OPENSTUDIO_WEBSITE_DISPATCH_TOKEN != '' }}",
        })
        self.assertFalse(gate.get("continue-on-error"))
        self.assertNotIn("if", gate)
        if os.name == "nt" or not shutil.which("bash"):
            return
        for key in ("true", "false"):
            for token in ("true", "false"):
                with self.subTest(key=key, token=token):
                    result = subprocess.run(["bash", "-eo", "pipefail", "-c", gate["run"]],
                                            env={**os.environ, "HAS_UPDATER_KEY": key, "HAS_SITE_TOKEN": token},
                                            capture_output=True, timeout=10)
                    self.assertEqual(result.returncode == 0, key == token == "true")

    def test_enabled_tag_automatically_preflights_and_submits(self):
        self.assertTrue(self.job_runs("preflight-store"))
        self.assertTrue(self.job_runs("publish"))
        self.assertTrue(self.job_runs("submit-store"))
        for enabled, ref in (("false", "refs/tags/v0.1.04"), ("true", "refs/heads/develop")):
            with self.subTest(enabled=enabled, ref=ref):
                self.assertFalse(self.job_runs("preflight-store", enabled=enabled, ref=ref))
                self.assertFalse(self.job_runs("submit-store", enabled=enabled, ref=ref))

    def test_publication_followups_run_with_the_other_store_deferred(self):
        # v0.1.09 published successfully but GitHub skipped both follow-ups.
        snap_off = {"qualify-snap": "skipped", "preflight-snap": "skipped"}
        self.assertTrue(self.job_runs("publish-website", snap_off))
        self.assertTrue(self.job_runs("submit-store", snap_off))
        self.assertFalse(self.job_runs("submit-snap", snap_off))
        microsoft_off = {"certify-store-package": "skipped", "preflight-store": "skipped"}
        for job in ("publish-website", "submit-snap", "sync-snap-listing"):
            self.assertTrue(self.job_runs(job, microsoft_off, enabled="false", snap_enabled="true"))
            self.assertFalse(self.job_runs(job, microsoft_off, enabled="false", snap_enabled="true", cancelled=True))

    def test_store_readiness_failure_or_cancellation_blocks_release_publication(self):
        for status in ("failure", "cancelled", "skipped"):
            with self.subTest(status=status):
                self.assertFalse(self.job_runs("publish", {"preflight-store": status}))
        self.assertFalse(self.job_runs("publish", cancelled=True))

    def test_store_readiness_waits_for_validated_notes_and_windows_package(self):
        self.assertCountEqual(self.jobs["preflight-store"]["needs"], [
            "build-windows", "certify-store-package", "validate-release-notes",
        ])
        for dependency in self.jobs["preflight-store"]["needs"]:
            for status in ("failure", "cancelled", "skipped"):
                with self.subTest(dependency=dependency, status=status):
                    self.assertFalse(self.job_runs("preflight-store", {dependency: status}))

    def test_skipped_store_gate_only_allows_non_store_publication(self):
        results = {"preflight-store": "skipped"}
        self.assertTrue(self.job_runs("publish", results, enabled="false"))
        self.assertFalse(self.job_runs("publish", results, ref="refs/heads/develop"))
        self.assertTrue(self.job_runs("publish", results, enabled="false", ref="refs/heads/develop"))
        for status in ("failure", "cancelled"):
            with self.subTest(status=status):
                self.assertFalse(self.job_runs("publish", {"preflight-store": status}, enabled="false"))

    def test_enabled_store_requires_matching_tag_before_notes_or_builds(self):
        steps = self.jobs["validate-release-notes"]["steps"]
        guard = next(step for step in steps if step.get("name") == "Require exact release tag when Store is enabled")
        self.assertEqual(guard["shell"], "bash")
        self.assertLess(steps.index(guard), next(index for index, step in enumerate(steps) if step.get("id") == "notes"))
        for enabled, expected in (("true", True), ("false", False), ("", False)):
            with self.subTest(enabled=enabled):
                self.assertEqual(evaluate_condition(guard["if"], {
                    "vars.OPENSTUDIO_STORE_ENABLED": enabled,
                    "vars.OPENSTUDIO_SNAP_ENABLED": "false",
                }), expected)
        for name in ("build-windows", "build-macos", "build-linux"):
            needs = self.jobs[name]["needs"]
            self.assertIn("validate-release-notes", [needs] if isinstance(needs, str) else needs)

        if os.name == "nt":
            git = shutil.which("git")
            bash = Path(git).resolve().parent.parent / "bin/bash.exe" if git else None
            if bash is None or not bash.is_file():
                self.skipTest("Git Bash is required to execute the release tag guard on Windows")
        else:
            bash = shutil.which("bash")
            if bash is None:
                self.skipTest("Bash is required to execute the release tag guard")
        cases = (
            ("refs/tags/v0.1.04", "0.1.04", True),
            ("refs/tags/v0.1.04", "v0.1.04", True),
            ("refs/heads/develop", "0.1.04", False),
            ("refs/tags/v0.1.03", "0.1.04", False),
            ("refs/tags/v0.1.04", "0.1.03", False),
        )
        for ref, version, expected in cases:
            with self.subTest(ref=ref, version=version):
                result = subprocess.run(
                    [str(bash), "--noprofile", "--norc", "-eo", "pipefail", "-c", guard["run"]],
                    env={**os.environ, "GITHUB_REF": ref, "VERSION": version},
                    text=True, capture_output=True, timeout=15,
                )
                self.assertEqual(result.returncode == 0, expected, result.stdout + result.stderr)

    def test_each_failed_build_or_notes_gate_blocks_publication(self):
        for dependency in ("validate-release-notes", "build-windows", "build-macos", "build-linux"):
            for status in ("failure", "cancelled", "skipped"):
                with self.subTest(dependency=dependency, status=status):
                    self.assertFalse(self.job_runs("publish", {dependency: status}))

    def test_submission_requires_successful_publication_and_current_windows_package(self):
        for dependency in ("publish", "build-windows", "validate-release-notes"):
            self.assertIn(dependency, self.jobs["submit-store"]["needs"])
            for status in ("failure", "cancelled", "skipped"):
                with self.subTest(dependency=dependency, status=status):
                    self.assertFalse(self.job_runs("submit-store", {dependency: status}))
        self.assertFalse(self.job_runs("submit-store", cancelled=True))

    def test_website_failure_does_not_suppress_store_submission(self):
        self.assertEqual(self.jobs["publish-website"]["needs"], "publish")
        self.assertNotIn("publish-website", self.jobs["submit-store"]["needs"])
        self.assertTrue(self.job_runs("submit-store", {"publish-website": "failure"}))
        self.assertFalse(self.job_runs("publish-website", {"publish": "failure"}))
        publish_actions = [step.get("uses", "") for step in self.jobs["publish"]["steps"]]
        self.assertFalse(any("repository-dispatch" in action for action in publish_actions))

    def test_both_store_stages_reuse_the_validated_msix_artifact(self):
        uploads = [step for step in self.jobs["build-windows"]["steps"]
                   if "actions/upload-artifact@" in step.get("uses", "")
                   and step.get("with", {}).get("name") == "microsoft-store-package"]
        self.assertEqual(len(uploads), 1)
        self.assertIn("dist/store/*.msix", uploads[0]["with"]["path"].splitlines())
        self.assertEqual(uploads[0]["with"]["if-no-files-found"], "error")
        for name in ("certify-store-package", "preflight-store", "submit-store"):
            with self.subTest(job=name):
                downloads = [step["with"] for step in self.jobs[name]["steps"]
                             if "actions/download-artifact@" in step.get("uses", "")]
                self.assertEqual(downloads, [{"name": "microsoft-store-package", "path": "dist/store"}])
                self.assertFalse(any("package-windows-store.ps1" in step.get("run", "")
                                     for step in self.jobs[name]["steps"]))

    def test_prepublish_store_check_is_read_only_and_submission_rechecks_readiness(self):
        for name in ("preflight-store", "submit-store"):
            commands = [step["run"] for step in self.jobs[name]["steps"]
                        if "submit_store_release.py" in step.get("run", "")]
            self.assertIn("--preflight", commands[0])
            self.assertIn("--package-dir dist/store", commands[0])
            self.assertIn('--notes-file "$RELEASE_NOTES_FILE"', commands[0])
            self.assertIn("Require the exact release tag", [step.get("name") for step in self.jobs[name]["steps"]])
            if name == "preflight-store":
                self.assertEqual(len(commands), 1)
                self.assertNotIn("--submit", commands[0])
            else:
                self.assertEqual(len(commands), 2)
                self.assertIn("--submit", commands[1])
        self.assertIn("preflight-store", self.jobs["publish"]["needs"])

    def test_store_jobs_use_protected_environment_and_mutations_are_serialized(self):
        for name in ("preflight-store", "submit-store"):
            self.assertEqual(self.jobs[name]["environment"], "microsoft-store")
            self.assertEqual(self.jobs[name]["permissions"], {"contents": "read", "actions": "read"})
        self.assertEqual(self.jobs["submit-store"]["concurrency"], {
            "group": "openstudio-microsoft-store-submission", "cancel-in-progress": False,
        })

    def test_preflights_and_submission_share_the_reviewed_publishing_policy(self):
        config_path = "packaging/msix/release-publishing.json"
        policy = json.loads((ROOT / config_path).read_text(encoding="utf-8"))
        self.assertEqual(policy, [
            {"appId": "9N3MQ442VXGW", "releaseTag": tag, "targetPublishMode": "Immediate"}
            for tag in ("v0.1.05", "v0.1.09")
        ])
        commands = [step["run"] for name in ("preflight-store", "submit-store")
                    for step in self.jobs[name]["steps"]
                    if "submit_store_release.py" in step.get("run", "")]
        self.assertEqual(len(commands), 3)
        for command in commands:
            with self.subTest(command=command):
                arguments = shlex.split(command)
                self.assertEqual(arguments.count("--publishing-config"), 1)
                self.assertEqual(arguments[arguments.index("--publishing-config") + 1], config_path)


if __name__ == "__main__":
    unittest.main()
