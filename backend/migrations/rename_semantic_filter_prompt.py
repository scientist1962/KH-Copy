"""
Rename semantic_filter storage shape: {criteria, user_prompt_template?, ...}
becomes {prompt: {system_prompt, user_prompt_template}, ...}.

Old shape (varies by record vintage):
    semantic_filter = {
        "enabled": bool,
        "criteria": str,                          # legacy: was the system instruction
        "user_prompt_template": str | None,       # added later, sometimes absent
        "threshold": float,
    }

New shape:
    semantic_filter = {
        "enabled": bool,
        "prompt": {
            "system_prompt": str,                 # was 'criteria'
            "user_prompt_template": str,          # promoted into prompt
        },
        "threshold": float,
    }

Walks every research_streams row, parses retrieval_config JSON, transforms each
nested semantic_filter under broad_search.queries[i], and writes the row back.

Idempotent: if a record already has the new shape, it's left alone.

Run:
    ENVIRONMENT=production python -m migrations.rename_semantic_filter_prompt          # dry-run
    ENVIRONMENT=production python -m migrations.rename_semantic_filter_prompt --apply  # write
"""

import argparse
import copy
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from sqlalchemy import text
from database import SessionLocal

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def _migrate_filter(filter_blob: dict) -> tuple[dict, bool]:
    """Return (new_blob, changed). Idempotent."""
    if not isinstance(filter_blob, dict):
        return filter_blob, False

    # Already migrated?
    if "prompt" in filter_blob and isinstance(filter_blob.get("prompt"), dict):
        return filter_blob, False

    new_blob = {
        "enabled": filter_blob.get("enabled", False),
        "prompt": {
            "system_prompt": filter_blob.get("criteria", "") or "",
            "user_prompt_template": filter_blob.get("user_prompt_template", "") or "",
        },
        "threshold": filter_blob.get("threshold", 0.7),
    }
    return new_blob, True


def _migrate_retrieval_config(rc: dict) -> tuple[dict, int]:
    """Return (new_config, count_of_filters_migrated)."""
    if not isinstance(rc, dict):
        return rc, 0

    new_rc = copy.deepcopy(rc)
    broad_search = new_rc.get("broad_search") or {}
    queries = broad_search.get("queries") or []
    migrated = 0
    for q in queries:
        sf = q.get("semantic_filter")
        if isinstance(sf, dict):
            new_sf, changed = _migrate_filter(sf)
            if changed:
                q["semantic_filter"] = new_sf
                migrated += 1
    return new_rc, migrated


def run(apply: bool):
    db = SessionLocal()
    total_streams = 0
    streams_changed = 0
    filters_migrated = 0
    try:
        rows = db.execute(text(
            "SELECT stream_id, retrieval_config FROM research_streams"
        )).fetchall()
        total_streams = len(rows)
        logger.info(f"Inspecting {total_streams} research_streams rows...")

        for row in rows:
            stream_id, rc_raw = row[0], row[1]
            if rc_raw is None:
                continue
            # MariaDB JSON column → Python may already give us a dict
            if isinstance(rc_raw, str):
                try:
                    rc = json.loads(rc_raw)
                except json.JSONDecodeError:
                    logger.warning(f"  stream_id={stream_id}: retrieval_config is not valid JSON, skipping")
                    continue
            else:
                rc = rc_raw

            new_rc, migrated = _migrate_retrieval_config(rc)
            if migrated > 0:
                streams_changed += 1
                filters_migrated += migrated
                logger.info(f"  stream_id={stream_id}: {migrated} filter(s) migrated")
                if apply:
                    db.execute(
                        text("UPDATE research_streams SET retrieval_config = :rc WHERE stream_id = :sid"),
                        {"rc": json.dumps(new_rc), "sid": stream_id},
                    )

        logger.info(
            f"Summary: {streams_changed}/{total_streams} streams had filters needing migration; "
            f"{filters_migrated} filter(s) total."
        )
        if apply:
            db.commit()
            logger.info("APPLIED: changes committed.")
        else:
            logger.info("DRY RUN: no changes written. Re-run with --apply to commit.")
    except Exception:
        db.rollback()
        logger.exception("Migration failed; rolled back.")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="Actually commit changes (default is dry-run)")
    args = parser.parse_args()
    run(apply=args.apply)
