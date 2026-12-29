import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import qualify_indic_speech as qa


class WorkerMemoryTests(unittest.TestCase):
    def test_accounts_for_launcher_and_child_without_summing_lifetime_peaks(self):
        class ProcessGone(Exception):
            pass

        launcher, worker, retired = Mock(), Mock(), Mock()
        launcher.children.side_effect = [[worker, retired], [worker]]
        launcher.memory_info.return_value = SimpleNamespace(rss=5, peak_wset=7, private=1)
        worker.memory_info.side_effect = [SimpleNamespace(rss=400, peak_wset=700, private=350),
                                         SimpleNamespace(rss=500, peak_wset=900, private=480)]
        retired.memory_info.side_effect = ProcessGone()
        with patch.object(qa, "psutil", SimpleNamespace(Process=lambda pid: launcher, Error=ProcessGone)), \
                patch.object(qa.time, "monotonic", return_value=10):
            memory = qa.WorkerMemory(1)
            memory.sample()
            memory.sample()  # Reuse the discovered processes inside the refresh interval.
            launcher.children.assert_called_once_with(recursive=True)
            worker.is_running.return_value = False  # The worker exited before final publication.
            memory.sample(refresh=True)
        self.assertEqual(memory.report(), {
            "instancePeakWorkingSetBytes": 900, "sampledPeakPrivateBytes": 480,
            "sampledPeakTreeWorkingSetBytes": 505, "sampledPeakTreePrivateBytes": 481,
            "maxSampledTreeProcesses": 2,
        })


if __name__ == "__main__":
    unittest.main()
