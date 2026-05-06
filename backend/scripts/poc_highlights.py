"""
POC: Highlights Pipeline

Runs the full conceptual dependency chain on articles from an existing report:
  1. Summary Prompt:              title + abstract → neutral AI summary
  2. Stance Analysis Prompt:      neutral summary + stream purpose → stance analysis
  3. Filter Criteria (relevance): neutral summary + stance → relevance score + reason
  4a. Opinionated Summary Prompt: stance + relevance reason → opinionated summary
  4b. Salience Prompt:            relevance reason + stance (clarity) → salience score
  5. Top-5 Selection:             salience rank + category diversity (algorithmic)
  6. Highlight Blurb Prompt:      opinionated summary + relevance reason + selection → blurb

Usage:
    cd backend
    python scripts/poc_highlights.py [--report-id 139] [--limit 10]
"""

import asyncio
import argparse
import json
import os
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from dotenv import load_dotenv
_env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env.production')
load_dotenv(_env_path, override=True)

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlalchemy import select

from models import Report, ReportArticleAssociation, Article, WipArticle, ResearchStream
from agents.prompts.llm import call_llm, ModelConfig, LLMOptions, LLMResult
from utils.date_utils import format_pub_date

DB_HOST = os.environ["DB_HOST"]
DB_PORT = int(os.environ.get("DB_PORT", "3306"))
DB_USER = os.environ["DB_USER"]
DB_PASSWORD = os.environ["DB_PASSWORD"]
DB_NAME = "kh2"  # POC always uses prod
DATABASE_URL = f"mysql+aiomysql://{DB_USER}:{DB_PASSWORD}@{DB_HOST}:{DB_PORT}/{DB_NAME}"

MODEL = ModelConfig(model_id="gpt-5-mini", temperature=0.3, max_tokens=4096)
MODEL_STRUCTURED = ModelConfig(model_id="gpt-5-mini", temperature=0.2, max_tokens=4096)


# =============================================================================
# PROMPTS — one per step in the dependency chain
# =============================================================================

# Step 1: Neutral AI Summary
SUMMARY_SYSTEM = """You are an expert research analyst who synthesizes scientific literature.
Write a concise, factual summary of the article. No opinion, no interpretation of implications.
2-4 sentences, 50-100 words. Technical but accessible."""

SUMMARY_USER = """Summarize this article:

Title: {title}
Abstract: {abstract}"""

# Step 2: Stance Analysis
STANCE_SYSTEM = """You are an expert litigation analyst evaluating scientific articles for asbestos and talc product liability litigation.

Classify the article's stance:
- pro-defense: Findings suggest alternative causation, genetic predisposition, product safety, or methodological weaknesses in plaintiff-favorable studies
- pro-plaintiff: Findings establish harm, exposure-disease causation, or support injury claims
- neutral: Purely descriptive or methodological
- mixed: Evidence supports both sides

Focus on: causation conclusions, exposure-disease links, alternative causation evidence, and how expert witnesses would use this."""

STANCE_USER = """Analyze this article's litigation stance:

# Stream Context
{stream_purpose}

# Article
{neutral_summary}

Provide your assessment."""

STANCE_SCHEMA = {
    "type": "object",
    "properties": {
        "stance": {"type": "string", "enum": ["pro-defense", "pro-plaintiff", "neutral", "mixed"]},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        "analysis": {"type": "string", "description": "2-3 sentence explanation"},
        "key_factors": {"type": "array", "items": {"type": "string"}, "description": "2-4 key factors"},
    },
    "required": ["stance", "confidence", "analysis", "key_factors"],
}

# Step 3: Relevance (Filter Criteria IS the prompt)
FILTER_CRITERIA_SYSTEM = """You are a relevance scoring function for an asbestos and talc litigation research service.

Score how relevant this article is to the litigation research stream. Consider:
- Direct asbestos/talc exposure and health outcome studies: highest relevance
- Genetic predisposition to cancers litigated in asbestos/talc (mesothelioma, ovarian, lung): high relevance
- Diagnostic methods for asbestos-related diseases: high relevance
- Epidemiology of asbestos-related cancers: high relevance
- General oncology without exposure/predisposition angle: low relevance
- Corrections, errata, editor replies: very low relevance"""

FILTER_CRITERIA_USER = """Score this article's relevance:

# Article Understanding
{neutral_summary}

# Litigation Implications
{stance_analysis}

Provide a relevance score and explain why this article matters (or doesn't) for asbestos/talc litigation research."""

RELEVANCE_SCHEMA = {
    "type": "object",
    "properties": {
        "score": {"type": "number", "minimum": 0, "maximum": 1},
        "reason": {"type": "string", "description": "2-4 sentences explaining relevance"},
    },
    "required": ["score", "reason"],
}

# Step 4a: Opinionated Summary
OPINION_SYSTEM = """You are a litigation research analyst writing article summaries for legal professionals.
Rewrite the article summary through the lens of its litigation implications.
Emphasize the findings that matter most for the legal context.
2-4 sentences. Be direct about what this means for litigation strategy."""

OPINION_USER = """Write a litigation-oriented summary:

# Stance Assessment
{stance_analysis}

# Why It's Relevant
{relevance_reason}

Write the opinionated summary emphasizing what matters for litigation."""

# Step 4b: Salience Score
SALIENCE_SYSTEM = """You are evaluating whether a research article stands out enough to be highlighted in a weekly report summary.

High-salience articles have:
- Concrete, quantified findings (percentages, cohort sizes, death counts, projections)
- Novel methods with practical application
- First-of-kind genetic/molecular discoveries
- Striking case reports (unusual demographics, rare presentations)
- Population-level burden or risk quantification

Low-salience articles are:
- Broad narrative reviews with no new data
- Incremental methodology improvements
- Corrections, errata, editor replies
- Quality-of-life studies without a causation angle"""

SALIENCE_USER = """Score how much this article stands out:

# Why It's Relevant
{relevance_reason}

# Litigation Clarity
Stance: {stance}, Confidence: {stance_confidence}

Does this article have a concrete finding that a busy reader would want to know about? Score 0.0-1.0."""

SALIENCE_SCHEMA = {
    "type": "object",
    "properties": {
        "score": {"type": "number", "minimum": 0, "maximum": 1},
        "reason": {"type": "string", "description": "1-2 sentences on what makes it stand out (or not)"},
    },
    "required": ["score", "reason"],
}

# Step 6: Highlight Blurb
BLURB_SYSTEM = """You are writing article highlights for a weekly research report read by busy professionals.

Each highlight has two parts:
1. **Headline**: 5-9 words, plain English, 8th-grade reading level. Lead with the FINDING, not the method.
2. **Takeaway**: 10-20 words explaining why it matters. Include one concrete number from the article if available.

Rules:
- Replace ALL jargon: BAP1/BRCA1 → "gene defect", HRD → "DNA repair problems", chrysotile → "asbestos", germline → "inherited", Mendelian randomization → "genetic study", in vitro → "lab experiments"
- Neutral, journalistic tone — never mention litigation
- The opinionated summary tells you WHICH finding to emphasize — use its emphasis but not its tone"""

BLURB_USER = """Write a highlight for this article:

# What to Emphasize (from litigation analysis — do NOT use this tone, just the emphasis)
{opinionated_summary}

# Why It Matters
{relevance_reason}

Generate exactly one headline and one takeaway."""

BLURB_SCHEMA = {
    "type": "object",
    "properties": {
        "headline": {"type": "string", "description": "5-9 word plain-English headline"},
        "takeaway": {"type": "string", "description": "10-20 word takeaway with concrete number if available"},
    },
    "required": ["headline", "takeaway"],
}


# =============================================================================
# Data loading
# =============================================================================

def format_authors(authors_json):
    if not authors_json:
        return ""
    if isinstance(authors_json, list):
        return ", ".join(str(a) for a in authors_json[:5])
    return str(authors_json)

def first_author_surname(authors_json):
    if not authors_json or not isinstance(authors_json, list) or not authors_json:
        return ""
    first = authors_json[0]
    if isinstance(first, str):
        return first.split(",")[0].split()[0]
    return ""


async def load_articles(session, report_id, limit):
    """Load articles from a report with their wip data."""
    stmt = (
        select(ReportArticleAssociation, Article, WipArticle)
        .join(Article, ReportArticleAssociation.article_id == Article.article_id)
        .outerjoin(WipArticle, ReportArticleAssociation.wip_article_id == WipArticle.id)
        .where(
            ReportArticleAssociation.report_id == report_id,
            ReportArticleAssociation.is_hidden == False,
        )
        .order_by(ReportArticleAssociation.ranking.is_(None), ReportArticleAssociation.ranking.asc())
        .limit(limit)
    )
    result = await session.execute(stmt)
    return result.all()


async def load_stream(session, report_id):
    """Load the stream for a report."""
    # Get stream_id from report first
    report_stmt = select(Report.research_stream_id).where(Report.report_id == report_id)
    report_result = await session.execute(report_stmt)
    stream_id = report_result.scalar_one()
    # Then load stream
    stream_stmt = select(ResearchStream).where(ResearchStream.stream_id == stream_id)
    stream_result = await session.execute(stream_stmt)
    return stream_result.scalar_one()


# =============================================================================
# Pipeline steps
# =============================================================================

async def step1_neutral_summary(articles):
    """Title + Abstract → Neutral AI Summary"""
    print(f"\n{'='*60}")
    print(f"STEP 1: Generating neutral summaries for {len(articles)} articles...")
    items = [{"title": a["title"], "abstract": a["abstract"]} for a in articles]
    results = await call_llm(
        system_message=SUMMARY_SYSTEM,
        user_message=SUMMARY_USER,
        values=items,
        model_config=MODEL,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        articles[i]["neutral_summary"] = r.data if r.ok else f"ERROR: {r.error}"
        status = "OK" if r.ok else "ERR"
        print(f"  [{status}] {articles[i]['title'][:70]}...")
    return articles


async def step2_stance_analysis(articles, stream_purpose):
    """Neutral Summary + Stream Purpose → Stance Analysis"""
    print(f"\n{'='*60}")
    print(f"STEP 2: Analyzing stance for {len(articles)} articles...")
    items = [{"neutral_summary": a["neutral_summary"], "stream_purpose": stream_purpose} for a in articles]
    results = await call_llm(
        system_message=STANCE_SYSTEM,
        user_message=STANCE_USER,
        values=items,
        model_config=MODEL_STRUCTURED,
        response_schema=STANCE_SCHEMA,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        if r.ok:
            articles[i]["stance"] = r.data
            print(f"  [{r.data['stance']}@{r.data['confidence']:.1f}] {articles[i]['title'][:60]}...")
        else:
            articles[i]["stance"] = {"stance": "unclear", "confidence": 0, "analysis": r.error, "key_factors": []}
            print(f"  [ERR] {articles[i]['title'][:60]}...")
    return articles


async def step3_relevance(articles):
    """Neutral Summary + Stance → Relevance Score + Reason"""
    print(f"\n{'='*60}")
    print(f"STEP 3: Scoring relevance for {len(articles)} articles...")
    items = [{
        "neutral_summary": a["neutral_summary"],
        "stance_analysis": a["stance"]["analysis"],
    } for a in articles]
    results = await call_llm(
        system_message=FILTER_CRITERIA_SYSTEM,
        user_message=FILTER_CRITERIA_USER,
        values=items,
        model_config=MODEL_STRUCTURED,
        response_schema=RELEVANCE_SCHEMA,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        if r.ok:
            articles[i]["relevance_score"] = r.data["score"]
            articles[i]["relevance_reason"] = r.data["reason"]
            print(f"  [rel={r.data['score']:.2f}] {articles[i]['title'][:60]}...")
        else:
            articles[i]["relevance_score"] = 0
            articles[i]["relevance_reason"] = f"ERROR: {r.error}"
            print(f"  [ERR] {articles[i]['title'][:60]}...")
    return articles


async def step4a_opinionated_summary(articles):
    """Stance + Relevance Reason → Opinionated Summary"""
    print(f"\n{'='*60}")
    print(f"STEP 4a: Generating opinionated summaries for {len(articles)} articles...")
    items = [{
        "stance_analysis": a["stance"]["analysis"],
        "relevance_reason": a["relevance_reason"],
    } for a in articles]
    results = await call_llm(
        system_message=OPINION_SYSTEM,
        user_message=OPINION_USER,
        values=items,
        model_config=MODEL,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        articles[i]["opinionated_summary"] = r.data if r.ok else f"ERROR: {r.error}"
        status = "OK" if r.ok else "ERR"
        print(f"  [{status}] {articles[i]['title'][:70]}...")
    return articles


async def step4b_salience(articles):
    """Relevance Reason + Stance (clarity) → Salience Score"""
    print(f"\n{'='*60}")
    print(f"STEP 4b: Scoring salience for {len(articles)} articles...")
    items = [{
        "relevance_reason": a["relevance_reason"],
        "stance": a["stance"]["stance"],
        "stance_confidence": str(a["stance"]["confidence"]),
    } for a in articles]
    results = await call_llm(
        system_message=SALIENCE_SYSTEM,
        user_message=SALIENCE_USER,
        values=items,
        model_config=MODEL_STRUCTURED,
        response_schema=SALIENCE_SCHEMA,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        if r.ok:
            articles[i]["salience_score"] = r.data["score"]
            articles[i]["salience_reason"] = r.data["reason"]
            print(f"  [sal={r.data['score']:.2f}] {articles[i]['title'][:60]}...")
        else:
            articles[i]["salience_score"] = 0
            articles[i]["salience_reason"] = f"ERROR: {r.error}"
            print(f"  [ERR] {articles[i]['title'][:60]}...")
    return articles


def step5_selection(articles, top_n=5):
    """Salience Score + Category Diversity → Top-5 Selection (algorithmic)"""
    print(f"\n{'='*60}")
    print(f"STEP 5: Selecting top {top_n} by salience...")

    # Filter: relevance >= 0.7 and not a correction/erratum
    candidates = [
        a for a in articles
        if a["relevance_score"] >= 0.7
        and not any(a["title"].lower().startswith(w) for w in ["correction:", "retraction:", "erratum:"])
    ]
    print(f"  {len(candidates)} candidates after relevance filter (>= 0.7)")

    # Sort by salience descending
    candidates.sort(key=lambda a: a["salience_score"], reverse=True)

    # Greedy pick with category diversity (max 2 per category)
    selected = []
    category_counts = {}
    for a in candidates:
        cats = a.get("categories", [])
        primary_cat = cats[0] if cats else "uncategorized"

        if category_counts.get(primary_cat, 0) >= 2:
            continue

        selected.append(a)
        category_counts[primary_cat] = category_counts.get(primary_cat, 0) + 1

        if len(selected) >= top_n:
            break

    for i, s in enumerate(selected, 1):
        print(f"  #{i} [sal={s['salience_score']:.2f}] {s['title'][:70]}...")

    return selected


async def step6_blurb(selected):
    """Opinionated Summary + Relevance Reason → Highlight Blurb"""
    print(f"\n{'='*60}")
    print(f"STEP 6: Generating blurbs for {len(selected)} selected articles...")
    items = [{
        "opinionated_summary": a["opinionated_summary"],
        "relevance_reason": a["relevance_reason"],
    } for a in selected]
    results = await call_llm(
        system_message=BLURB_SYSTEM,
        user_message=BLURB_USER,
        values=items,
        model_config=MODEL_STRUCTURED,
        response_schema=BLURB_SCHEMA,
        options=LLMOptions(max_concurrent=5),
    )
    for i, r in enumerate(results):
        if r.ok:
            selected[i]["highlight"] = r.data
            print(f"  {r.data['headline']}")
            print(f"    → {r.data['takeaway']}")
        else:
            selected[i]["highlight"] = {"headline": "ERROR", "takeaway": r.error}
            print(f"  [ERR] {selected[i]['title'][:60]}...")
    return selected


# =============================================================================
# Main
# =============================================================================

async def main():
    parser = argparse.ArgumentParser(description="POC: Highlights Pipeline")
    parser.add_argument("--report-id", type=int, default=139, help="Report ID to process")
    parser.add_argument("--limit", type=int, default=10, help="Max articles to process")
    args = parser.parse_args()

    print(f"Highlights Pipeline POC")
    print(f"DB: {DB_NAME}@{DB_HOST}")
    print(f"Report: {args.report_id}, Limit: {args.limit}")

    engine = create_async_engine(DATABASE_URL, echo=False)
    Session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with Session() as session:
        # Load data
        stream = await load_stream(session, args.report_id)
        stream_purpose = stream.purpose or "Asbestos and talc litigation research"
        print(f"Stream: {stream.stream_name}")
        print(f"Purpose: {stream_purpose}")

        rows = await load_articles(session, args.report_id, args.limit)
        print(f"Loaded {len(rows)} articles")

        # Build article dicts with raw inputs
        articles = []
        for assoc, article, wip in rows:
            articles.append({
                "article_id": article.article_id,
                "pmid": article.pmid,
                "title": article.title,
                "abstract": article.abstract or "",
                "authors": format_authors(article.authors),
                "first_author": first_author_surname(article.authors),
                "journal": article.journal,
                "pub_date": format_pub_date(article.pub_year, article.pub_month, article.pub_day),
                "categories": assoc.presentation_categories or [],
                "rank": assoc.ranking,
                # Existing pipeline data (for comparison)
                "existing_filter_score": wip.filter_score if wip else None,
                "existing_filter_reason": (wip.filter_score_reason or "")[:200] if wip else None,
            })

    await engine.dispose()

    # Run the pipeline
    articles = await step1_neutral_summary(articles)
    articles = await step2_stance_analysis(articles, stream_purpose)
    articles = await step3_relevance(articles)
    articles = await step4a_opinionated_summary(articles)
    articles = await step4b_salience(articles)
    selected = step5_selection(articles)
    selected = await step6_blurb(selected)

    # Final output
    print(f"\n{'='*60}")
    print(f"FINAL HIGHLIGHTS")
    print(f"{'='*60}")
    for i, s in enumerate(selected, 1):
        h = s["highlight"]
        print(f"\n{i}. {h['headline']}")
        print(f"   {h['takeaway']}")
        print(f"   ({s['first_author']}, {s['pub_date']} — {s['journal']})")
        print(f"   [salience={s['salience_score']:.2f} relevance={s['relevance_score']:.2f} stance={s['stance']['stance']}]")

    # Compare with SME picks
    print(f"\n{'='*60}")
    print(f"COMPARISON: SME Highlights for this report")
    print(f"{'='*60}")
    sme_picks = ["Davidson", "Li", "Pehrsson", "Camacho-Valenzuela", "Iida"]
    for a in articles:
        is_sme = a["first_author"] in sme_picks
        is_selected = a in selected
        match = "MATCH" if (is_sme and is_selected) else ("MISS-sme" if is_sme else ("MISS-algo" if is_selected else ""))
        if match:
            print(f"  [{match:>8}] sal={a['salience_score']:.2f} rel={a['relevance_score']:.2f} {a['first_author']} | {a['title'][:60]}")

    # Dump full results
    out_path = os.path.join(os.path.dirname(__file__), "poc_highlights_output.json")
    output = {
        "report_id": args.report_id,
        "all_articles": [{
            "pmid": a["pmid"],
            "title": a["title"],
            "first_author": a["first_author"],
            "neutral_summary": a["neutral_summary"],
            "stance": a["stance"],
            "relevance_score": a["relevance_score"],
            "relevance_reason": a["relevance_reason"],
            "opinionated_summary": a["opinionated_summary"],
            "salience_score": a["salience_score"],
            "salience_reason": a.get("salience_reason", ""),
            "existing_filter_score": a["existing_filter_score"],
        } for a in articles],
        "selected_highlights": [{
            "pmid": s["pmid"],
            "title": s["title"],
            "first_author": s["first_author"],
            "headline": s["highlight"]["headline"],
            "takeaway": s["highlight"]["takeaway"],
            "salience_score": s["salience_score"],
            "relevance_score": s["relevance_score"],
            "stance": s["stance"]["stance"],
        } for s in selected],
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, default=str)
    print(f"\nFull results written to {out_path}")


if __name__ == "__main__":
    asyncio.run(main())
