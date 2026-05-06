"""
Migration: Copy ai_summary column values into ai_enrichments["article_summary"]

This backfills existing data so that all article summaries live in the
ai_enrichments JSON alongside stance_analysis, opinionated_summary, etc.

The ai_summary column is kept (not dropped) for backward compatibility.
The model's set_enrichment() method writes to both places going forward.

Usage:
    cd backend
    python migrations/migrate_ai_summary_to_enrichments.py [--dry-run]
"""
import asyncio
import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env.production'))

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlalchemy import text

DB_HOST = os.environ["DB_HOST"]
DB_PORT = int(os.environ.get("DB_PORT", "3306"))
DB_USER = os.environ["DB_USER"]
DB_PASSWORD = os.environ["DB_PASSWORD"]
DB_NAME = os.environ.get("DB_NAME", "kh2")
DATABASE_URL = f"mysql+aiomysql://{DB_USER}:{DB_PASSWORD}@{DB_HOST}:{DB_PORT}/{DB_NAME}"


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Preview without writing")
    args = parser.parse_args()

    engine = create_async_engine(DATABASE_URL, echo=False)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as session:
        # Count rows that need migration
        result = await session.execute(text("""
            SELECT COUNT(*) FROM report_article_associations
            WHERE ai_summary IS NOT NULL
            AND ai_summary != ''
            AND (ai_enrichments IS NULL OR JSON_EXTRACT(ai_enrichments, '$.article_summary') IS NULL)
        """))
        count = result.scalar()
        print(f"Found {count} associations to migrate")

        if count == 0:
            print("Nothing to migrate")
            await engine.dispose()
            return

        if args.dry_run:
            # Show sample
            result = await session.execute(text("""
                SELECT report_id, article_id, LEFT(ai_summary, 80) as summary_preview
                FROM report_article_associations
                WHERE ai_summary IS NOT NULL AND ai_summary != ''
                AND (ai_enrichments IS NULL OR JSON_EXTRACT(ai_enrichments, '$.article_summary') IS NULL)
                LIMIT 5
            """))
            print("Sample rows:")
            for row in result.all():
                print(f"  report={row[0]} article={row[1]}: {row[2]}...")
            print(f"\nDry run — {count} rows would be updated. Run without --dry-run to apply.")
        else:
            # Migrate: merge article_summary into ai_enrichments JSON
            # For NULL ai_enrichments, create new JSON object
            await session.execute(text("""
                UPDATE report_article_associations
                SET ai_enrichments = JSON_SET(
                    COALESCE(ai_enrichments, '{}'),
                    '$.article_summary',
                    ai_summary
                )
                WHERE ai_summary IS NOT NULL
                AND ai_summary != ''
                AND (ai_enrichments IS NULL OR JSON_EXTRACT(ai_enrichments, '$.article_summary') IS NULL)
            """))
            await session.commit()
            print(f"Migrated {count} associations")

    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
