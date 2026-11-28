"""WO-2312: one test file at a time on the shared LinuxCNC simulator.

Runs INSIDE liencam-linuxcnc-sim (the WO-1982 simulator), started by
lcncSimLock.ts through `docker exec -i`. It takes an exclusive flock on the
lock file, says HELD, and keeps it until its stdin closes - the test process
ending its turn, or dying (the pipe, the ssh link or the docker exec stream
closes with it). The kernel drops the lock with this process, so a killed
test never leaves the simulator locked.

    python3 -u lcnc_sim_lock.py <lock file> <holder label>
"""
import fcntl
from pathlib import Path
import subprocess
import sys
import time

path = sys.argv[1]
label = sys.argv[2] if len(sys.argv) > 2 else 'unnamed holder'
lock = open(path, 'a+')
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    lock.seek(0)
    print('WAITING ' + (lock.read().strip() or 'an unnamed holder'), flush=True)
    fcntl.flock(lock, fcntl.LOCK_EX)
lock.truncate(0)
lock.write(f"{label} since {time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}\n")
lock.flush()
# Check only while holding the turn, before HELD lets reset/fixtures run.
# A failed probe exits and drops flock; the caller never owns cleanup work.
# Use the uploaded branch probe even when the container image predates it.
try:
    health = subprocess.run(
        [sys.executable, str(Path(__file__).with_name('health.py')), '--status-only', '--timeout', '2'],
        capture_output=True, text=True, timeout=8,
    )
    if health.returncode:
        raise RuntimeError(health.stderr.strip() or health.stdout.strip())
except (RuntimeError, subprocess.TimeoutExpired) as error:
    print(f'LinuxCNC simulator NML unhealthy: {error}. '
          'Inspect container logs, then recover with tools/lcnc-sim/spark-stop.sh + spark-start.sh.',
          file=sys.stderr, flush=True)
    sys.exit(1)
print('HELD', flush=True)
sys.stdin.read()
