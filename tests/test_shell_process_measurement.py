import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "measure_shell_process", Path(__file__).resolve().parents[1] / "scripts" / "measure-shell-process.py"
)
MEASURE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MEASURE)


class MeasurementTests(unittest.TestCase):
    def test_stat_with_parentheses_and_spaces(self):
        fields = ["S"] + ["0"] * 19
        fields[11], fields[12], fields[19] = "140", "20", "999"
        self.assertEqual(MEASURE.parse_stat("42 (shell ) name) " + " ".join(fields)),
                         {"cpu_ticks": 160, "start_ticks": 999})
        with self.assertRaises(ValueError):
            MEASURE.parse_stat("invalid")

    def test_memory_and_cpu_units(self):
        self.assertEqual(MEASURE.read_kib("Rss: 99 kB\nPss: 42 kB\n", "Pss"), 42)
        self.assertIsNone(MEASURE.read_kib("VmSize: 55 kB\n", "VmRSS"))
        self.assertAlmostEqual(MEASURE.cpu_percent(100, 250, 3, 100), 50)
        with self.assertRaises(ValueError):
            MEASURE.cpu_percent(10, 9, 1, 100)

    def test_reject_invalid_durations(self):
        for seconds, interval in [(0, 1), (1, 0), (float("nan"), 1), (1, float("inf"))]:
            with self.assertRaises(ValueError):
                MEASURE.collect(os.getpid(), seconds, interval, "invalid")

    def test_reads_a_real_process(self):
        result = MEASURE.collect(os.getpid(), 0.04, 0.02, "self-test")
        self.assertEqual(result["pid"], os.getpid())
        self.assertGreaterEqual(result["elapsed_s"], 0.04)
        self.assertGreater(result["rss_kib_median"], 0)
        self.assertGreaterEqual(result["cpu_percent_one_core"], 0)
        self.assertEqual(result["samples"][0]["elapsed_s"], 0)
        self.assertGreaterEqual(len(result["samples"]), 3)

    def test_missing_pss_is_reported_as_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp:
            proc = Path(tmp)
            fields = ["S"] + ["0"] * 19
            (proc / "stat").write_text("42 (shell) " + " ".join(fields))
            (proc / "status").write_text("VmRSS: 123 kB\n")
            result = MEASURE.read_process(proc, include_pss=True)
            self.assertEqual(result["rss_kib"], 123)
            self.assertIsNone(result["pss_kib"])

    def test_reused_pid_is_rejected(self):
        first = {"cpu_ticks": 1, "start_ticks": 100, "rss_kib": 10, "pss_kib": 5}
        reused = {**first, "start_ticks": 101}
        with patch.object(MEASURE, "read_process", side_effect=[first, reused]), \
                patch.object(MEASURE.time, "monotonic", side_effect=[10, 10, 10.1]), \
                patch.object(MEASURE.time, "sleep"):
            with self.assertRaisesRegex(ValueError, "PID was reused"):
                MEASURE.collect(42, 0.1, 0.1, "reused")


if __name__ == "__main__":
    unittest.main()
