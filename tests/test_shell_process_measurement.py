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
        first = {"cpu_ticks": 1, "start_ticks": 100, "rss_kib": 10, "pss_kib": 5, "sample_time": 10}
        reused = {**first, "start_ticks": 101, "sample_time": 10.1}
        with patch.object(MEASURE, "read_process", side_effect=[first, reused]), \
                patch.object(MEASURE.time, "monotonic", return_value=10), \
                patch.object(MEASURE.time, "sleep"):
            with self.assertRaisesRegex(ValueError, "PID was reused"):
                MEASURE.collect(42, 0.1, 0.1, "reused")

    def test_slow_pss_is_included_in_the_cpu_window(self):
        class Clock:
            now = 0.0

            def monotonic(self):
                return self.now

            def sleep(self, delay):
                self.now += delay

        clock = Clock()

        class ProcPath:
            def __init__(self, name=""):
                self.name = name

            def __truediv__(self, name):
                return ProcPath(name)

            def read_text(self):
                if self.name == "stat":
                    fields = ["S"] + ["0"] * 19
                    fields[11] = str(round(clock.now * 100))
                    fields[19] = "42"
                    return "42 (shell) " + " ".join(fields)
                if self.name == "status":
                    return "VmRSS: 100 kB\n"
                if self.name == "smaps_rollup":
                    clock.now += 0.5
                    return "Pss: 80 kB\n"
                raise AssertionError(self.name)

        with patch.object(MEASURE, "time", clock), patch.object(MEASURE.os, "sysconf", return_value=100):
            result = MEASURE.collect(42, 1, 1, "slow PSS", proc_root=ProcPath())
        # The target runs for one full second between stat reads, including the
        # initial half-second PSS read. The final PSS read is outside the window.
        self.assertEqual(result["elapsed_s"], 1)
        self.assertEqual(result["cpu_percent_one_core"], 100)
        self.assertEqual(result["samples"][-1]["cpu_ticks"], 100)
        self.assertEqual(clock.now, 1.5)


if __name__ == "__main__":
    unittest.main()
