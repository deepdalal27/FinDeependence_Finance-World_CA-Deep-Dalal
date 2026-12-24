"""Temporary: run the finished collector on a GitHub runner and print the file it writes. Log only."""
import subprocess, sys
r = subprocess.run([sys.executable, "apps/gmp/collect.py", "--now"], capture_output=True, text=True)
print("LIVE exit", r.returncode); print("\n".join("LIVE " + x for x in (r.stdout + r.stderr).splitlines()))
print("\n".join("JSON" + x for x in open("apps/gmp/gmp-live.json", encoding="utf-8").read().splitlines()))
# second real run
