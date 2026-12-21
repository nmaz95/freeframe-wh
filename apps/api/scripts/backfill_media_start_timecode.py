"""Enqueue the one-off backfill of embedded source timecodes.

Reads the timecode of every video uploaded before `media_files.start_timecode`
existed, so the player and the DaVinci Resolve panel can count from it.

Usage (inside the api container):
    docker exec freeframe-api-1 python -m apps.api.scripts.backfill_media_start_timecode
Then watch the worker: docker logs -f freeframe-worker-1
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))

from apps.api.tasks.transcode_tasks import backfill_media_start_timecode

if __name__ == "__main__":
    res = backfill_media_start_timecode.delay()
    print(f"Backfill enqueued on the 'transcoding' queue (task id {res.id}).")
