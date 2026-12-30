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
        for name in ("verify-windows", "verify-macos", "verify-linux", "qualify-macos-candidate-intel"):
            with self.subTest(job=name):
                self.assertEqual(self.jobs[name]["env"]["VERSION"], expected)
        for name in ("diagnostic-snap", "qualify-snap", "support-packages"):
            with self.subTest(job=name):
                self.assertEqual(self.jobs[name]["with"]["version"], expected)

    def test_os_builds_validate_candidate_notes_before_build(self):
        for name in ("verify-windows", "verify-macos", "verify-linux"):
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
