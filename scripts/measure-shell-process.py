#!/usr/bin/env python3
"""Sample one Linux process without changing its settings or lifecycle."""

import argparse
import json
import math
import os
from pathlib import Path
import platform
import re
import statistics
import sys
import time


def parse_stat(text):
    # comm is enclosed in parentheses and may itself contain spaces or ')'.
    end = text.rfind(")")
    if end < 0:
        raise ValueError("invalid /proc stat")
    fields = text[end + 2:].split()  # starts at field 3 (state)
    if len(fields) < 20:
        raise ValueError("incomplete /proc stat")
    return {"cpu_ticks": int(fields[11]) + int(fields[12]), "start_ticks": int(fields[19])}


def read_kib(text, key):
    match = re.search(rf"^{re.escape(key)}:\s+(\d+)\s+kB$", text, re.MULTILINE)
    return int(match.group(1)) if match else None


def read_process(proc_dir, include_pss=False):
    # Bracket the stat read so CPU ticks and their timestamp describe the same
    # instant, even when reading smaps_rollup later takes a long time.
    before = time.monotonic()
    stat_text = (proc_dir / "stat").read_text()
    after = time.monotonic()
    stat = parse_stat(stat_text)
    stat["sample_time"] = (before + after) / 2
    stat["rss_kib"] = read_kib((proc_dir / "status").read_text(), "VmRSS")
    stat["pss_kib"] = None
    if include_pss:
        try:
            stat["pss_kib"] = read_kib((proc_dir / "smaps_rollup").read_text(), "Pss")
        except (PermissionError, FileNotFoundError):
            # Some systems restrict smaps_rollup even for a readable process.
            pass
    return stat


def cpu_percent(first_ticks, last_ticks, elapsed, clock_ticks):
    if elapsed <= 0 or clock_ticks <= 0 or last_ticks < first_ticks:
        raise ValueError("invalid CPU sample")
    return 100 * (last_ticks - first_ticks) / clock_ticks / elapsed


def collect(pid, seconds, interval, label, proc_root=Path("/proc")):
    if pid <= 0 or not math.isfinite(seconds) or not math.isfinite(interval) or seconds <= 0 or interval <= 0:
        raise ValueError("pid, seconds and interval must be positive")
    clock_ticks = os.sysconf("SC_CLK_TCK")
    proc_dir = proc_root / str(pid)
    first = read_process(proc_dir, include_pss=True)
    start = first["sample_time"]
    samples = [{"elapsed_s": 0.0, "cpu_ticks": first["cpu_ticks"], "rss_kib": first["rss_kib"]}]
    next_sample = min(interval, seconds)
    last = first
    while True:
        time.sleep(max(0, start + next_sample - time.monotonic()))
        last = read_process(proc_dir, include_pss=next_sample >= seconds)
        elapsed = last["sample_time"] - start
        if last["start_ticks"] != first["start_ticks"]:
            raise ValueError("PID was reused during measurement")
        samples.append({"elapsed_s": round(elapsed, 4), "cpu_ticks": last["cpu_ticks"], "rss_kib": last["rss_kib"]})
        if next_sample >= seconds:
            break
        next_sample = min(next_sample + interval, seconds)
    rss = [sample["rss_kib"] for sample in samples if sample["rss_kib"] is not None]
    return {
        "label": label,
        "pid": pid,
        "process_start_ticks": first["start_ticks"],
        "clock_ticks_per_second": clock_ticks,
        "elapsed_s": round(elapsed, 4),
        "cpu_percent_one_core": round(cpu_percent(first["cpu_ticks"], last["cpu_ticks"], elapsed, clock_ticks), 3),
        "rss_kib_median": statistics.median(rss) if rss else None,
        "pss_kib_start": first["pss_kib"],
        "pss_kib_end": last["pss_kib"],
        "kernel": platform.release(),
        "samples": samples,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pid", type=int, required=True, help="GNOME Shell process PID")
    parser.add_argument("--seconds", type=float, default=30, help="measurement duration (default: 30)")
    parser.add_argument("--interval", type=float, default=2, help="sample interval in seconds (default: 2)")
    parser.add_argument("--label", default="", help="scenario and revision, recorded verbatim")
    args = parser.parse_args()
    try:
        result = collect(args.pid, args.seconds, args.interval, args.label)
    except (OSError, ValueError) as error:
        print(f"measurement failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
