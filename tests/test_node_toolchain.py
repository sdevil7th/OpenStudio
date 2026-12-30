"""Keep the Node version used by CI and the offline QA bootstrap aligned."""
import json
from pathlib import Path
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]


class NodeToolchainTests(unittest.TestCase):
    def test_desktop_web_and_android_share_node_lts(self):
        frontend = ROOT / "frontend"
        version = (frontend / ".nvmrc").read_text().strip()
        self.assertRegex(version, r"^26\.\d+\.\d+$")
        self.assertEqual((ROOT / ".nvmrc").read_text().strip(), version)
        package = json.loads((frontend / "package.json").read_text(encoding="utf-8"))
        lock = json.loads((frontend / "package-lock.json").read_text(encoding="utf-8"))
        self.assertEqual(package["engines"]["node"], "^" + version)
        self.assertEqual(lock["packages"][""]["engines"], package["engines"])
        self.assertEqual(package["devEngines"]["runtime"],
                         {"name": "node", "version": "^" + version, "onFail": "error"})
        gradle = (ROOT / "apps/android/app/build.gradle.kts").read_text(encoding="utf-8")
        self.assertIn('workingDir(frontend)', gradle)
        self.assertIn('"run", "build:web"', gradle)

    def test_workflows_use_the_frontend_pin(self):
        workflows = ROOT / ".github/workflows"
        for path in workflows.glob("*.yml"):
            for job in yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"].values():
                for step in job.get("steps", []):
                    if step.get("uses", "").startswith("actions/setup-node@"):
                        with self.subTest(workflow=path.name, step=step.get("name")):
                            self.assertEqual(step["with"]["node-version-file"], "frontend/.nvmrc")
                            self.assertNotIn("node-version", step["with"])

    def test_mac_speech_bootstrap_uses_the_frontend_pin(self):
        version = (ROOT / "frontend/.nvmrc").read_text().strip()
        self.assertRegex(version, r"^\d+\.\d+\.\d+$")
        bootstrap = (ROOT / "tools/check_speech_desktop.py").read_text(encoding="utf-8")
        self.assertIn(f"node-v{version}-darwin-arm64", bootstrap)
        self.assertIn(f"https://nodejs.org/dist/v{version}/", bootstrap)
