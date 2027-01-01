"""Ensure pull requests qualify the same application version across jobs."""
from pathlib import Path
import re
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[1]


class VerifyCandidateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text(encoding="utf-8")
        cls.workflow = yaml.load(workflow, Loader=yaml.BaseLoader)
        cls.jobs = cls.workflow["jobs"]

    def test_dispatch_and_default_builds_follow_latest_app_notes(self):
        versions = [path.stem for path in (ROOT / "docs/releases").glob("*.md")
                    if re.fullmatch(r"\d+\.\d+\.\d+(?:\.\d+)?", path.stem)]
        candidate = max(versions, key=lambda value: tuple(map(int, value.split("."))))
        self.assertEqual(self.workflow["on"]["workflow_dispatch"]["inputs"]["version"]["default"], candidate)
        expected = "${{ inputs.version || '" + candidate + "' }}"
        for name in ("verify-windows", "verify-macos", "verify-macos-intel", "verify-linux", "qualify-macos-candidate-intel"):
            with self.subTest(job=name):
                self.assertEqual(self.jobs[name]["env"]["VERSION"], expected)
        for name in ("diagnostic-snap", "qualify-snap", "support-packages"):
            with self.subTest(job=name):
                self.assertEqual(self.jobs[name]["with"]["version"], expected)

    def test_os_builds_validate_candidate_notes_before_build(self):
        for name in ("verify-windows", "verify-macos", "verify-macos-intel", "verify-linux"):
            with self.subTest(job=name):
                steps = self.jobs[name]["steps"]
                build = next(i for i, step in enumerate(steps)
                             if "OPENSTUDIO_APP_VERSION=" in step.get("run", ""))
                gate = [step for step in steps[:build]
                        if re.search(r'tools/validate-release-notes\.py --version "\$(?:env:)?VERSION"',
                                     step.get("run", ""))]
                self.assertEqual(len(gate), 1)
                self.assertNotIn("if", gate[0])
                self.assertNotEqual(gate[0].get("continue-on-error"), "true")

    def test_shards_split_browser_coverage_only(self):
        browser = self.jobs["verify-input-profiles"]
        matrix = browser["strategy"]["matrix"]["include"]
        sizes = {"windows-latest": 8, "ubuntu-24.04": 4, "macos-15": 1}
        self.assertCountEqual(
            [(row["os"], row["shard"]) for row in matrix],
            [(os, f"{i}/{size}") for os, size in sizes.items() for i in range(1, size + 1)],
        )
        for cmd in ("npm test", "npm run test:e2e:types"):
            self.assertEqual([s.get("if") for s in browser["steps"] if s.get("run") == cmd],
                             ["startsWith(matrix.shard, '1/')"])
        runs = [s for s in browser["steps"] if s.get("run", "").startswith("npm run test:e2e --")]
        self.assertEqual(len(runs), 1)
        self.assertIn("--shard=${{ matrix.shard }}", runs[0]["run"])
        self.assertNotIn("if", runs[0])

    def test_linux_jobs_select_ubuntu_mirrors_before_downloading_packages(self):
        for job, install in (("verify-input-profiles", "playwright install-deps"),
                             ("verify-linux", "setup-linux-prereqs.sh")):
            with self.subTest(job=job):
                steps = self.jobs[job]["steps"]
                first_install = next(i for i, step in enumerate(steps)
                                     if install in step.get("run", ""))
                mirrors = [s for s in steps[:first_install]
                           if "tee /etc/apt/apt-mirrors.txt" in s.get("run", "")]
                self.assertEqual(len(mirrors), 1)
                self.assertEqual(mirrors[0]["if"], "runner.os == 'Linux'")
                self.assertNotIn("continue-on-error", mirrors[0])
                script = mirrors[0]["run"]
                self.assertIn("if [ -f /etc/apt/apt-mirrors.txt ]", script)
                self.assertIn("https://archive.ubuntu.com/ubuntu/", script)
                self.assertIn("https://security.ubuntu.com/ubuntu/", script)
                self.assertNotIn("azure.archive.ubuntu.com", script)

    def test_linux_browser_setup_is_bounded_and_keeps_both_engines(self):
        steps = self.jobs["verify-input-profiles"]["steps"]
        setup = [s for s in steps if s.get("if") == "runner.os == 'Linux'"
                 and "playwright install" in s.get("run", "")]
        self.assertEqual(len(setup), 2)
        for step, command in zip(setup, ("install-deps", "install")):
            self.assertIn(f"playwright {command} chromium webkit", step["run"])
            self.assertTrue(0 < int(step["timeout-minutes"]) <= 10)
            self.assertNotIn("continue-on-error", step)
        self.assertIn("trap 'sudo rm -f -- \"$config\"' EXIT", setup[0]["run"])
        self.assertLess(steps.index(setup[-1]), next(i for i, s in enumerate(steps)
                        if s.get("run", "").startswith("npm run test:e2e --")))

    def test_diagnostics_do_not_wait_for_support_or_consume_its_payload(self):
        arm = self.jobs["verify-macos"]
        intel = self.jobs["verify-macos-intel"]
        self.assertEqual(arm["needs"], "support-packages")
        self.assertNotIn("needs", intel)
        self.assertEqual(arm["strategy"]["matrix"]["os"], ["macos-15"])
        self.assertEqual(intel["strategy"]["matrix"]["os"], ["macos-15-intel"])
        for key in ("name", "if", "runs-on", "env", "steps"):
            self.assertEqual(arm[key], intel[key])
        self.assertIn("matrix.os == 'macos-15-intel' && 'ON' || 'OFF'", intel["env"]["CALLBACK_DIAGNOSTICS"])
        support = [s for s in intel["steps"] if s.get("with", {}).get("name") == "support-macos-universal"]
        self.assertEqual([s.get("if") for s in support], ["env.CALLBACK_DIAGNOSTICS == 'OFF'"])
        self.assertCountEqual(self.jobs["qualify-macos-candidate-intel"]["needs"],
                              ["verify-macos", "verify-macos-intel"])

    def test_universal_support_requires_successful_inputs(self):
        support = ROOT / ".github/workflows/support-qualification.yml"
        jobs = yaml.load(support.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)["jobs"]
        self.assertEqual(jobs["universal-macos"]["needs"], "native")
        self.assertEqual(jobs["universal-macos"]["if"],
                         "${{ !cancelled() && needs.native.result == 'success' }}")

    def test_only_pull_request_updates_cancel_prior_verification(self):
        policy = self.workflow["concurrency"]
        self.assertEqual(policy["cancel-in-progress"], "${{ github.event_name == 'pull_request' && github.run_attempt == '1' }}")
        self.assertIn("github.event.pull_request.number", policy["group"])
        self.assertIn("github.run_id", policy["group"])

    def test_verify_uses_pinned_ysfx_sources_on_every_native_platform(self):
        for name in ("verify-macos", "verify-macos-intel", "verify-linux", "verify-windows"):
            with self.subTest(job=name):
                commands = [s["run"] for s in self.jobs[name]["steps"] if s.get("name") == "Configure CMake"]
                self.assertEqual(len(commands), 1)
                self.assertIn("-DOPENSTUDIO_YSFX_ARCHIVES=ON", commands[0])
        module = (ROOT / "cmake/OpenStudioYSFX.cmake").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"URL_HASH SHA256=[0-9a-f]{64}\b", module)), 2)
        self.assertIn("GIT_SUBMODULES thirdparty/dr_libs", module)
        self.assertIn("NOT FETCHCONTENT_SOURCE_DIR_YSFX", module)
