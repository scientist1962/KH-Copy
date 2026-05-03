# Report Highlights Redesign

**Status:** Proposal  
**Date:** 2026-04-15  
**Updated:** 2026-04-28

## Summary

Replace the current executive summary (a 200–400 word prose paragraph) with a **highlights section**: 5 curated article callouts, each consisting of three parts:

1. **Plain-English headline** — a 5–9 word finding-first title at ~8th-grade reading level
2. **One-sentence takeaway** — 10–20 words explaining why it matters, with a concrete number when available
3. **Article identifier** — enough metadata to let the reader find the source article (first author, publication date, journal, and original title)

The change requires a new article-selection step whose evaluation rubric is grounded in the same criteria as the existing semantic filter, plus a new text-generation prompt for the highlight blurbs.

---

## 1. What We Have Today

### 1.1 Executive summary generation

**Pipeline stage:** `_stage_generate_executive_summary` in `pipeline_service.py:1021`  
**Service method:** `ReportSummaryService.generate_executive_summary()` in `report_summary_service.py:247`  
**Builder method:** `build_executive_summary_item()` in `report_summary_service.py:544`

The current exec summary is a single LLM call whose inputs are:

| Input | Source | How it's built |
|-------|--------|---------------|
| `stream_purpose` | `ResearchStream.purpose` | Verbatim |
| `articles_count` | Count of associations | Verbatim |
| `categories_count` | Count of category summaries | Verbatim |
| `categories_summaries` | `report.enrichments["category_summaries"]` | `**CategoryName**: summary_text` pairs, ordered by presentation config |
| `articles_summaries` | `assoc.ai_summary` for each article (max 30) | Joined with newlines |
| `articles_formatted` | Title, authors, journal, date, abstract (max 20 articles, abstracts truncated to 500 chars) | Formatted text block |

The system prompt asks for 3–5 paragraphs, 200–400 words, "executive audience" tone. The output is stored in `report.enrichments["executive_summary"]`.

**Problem:** The result is a dense paragraph that names categories and themes but never calls out specific articles. It reads like a meta-analysis summary, not like something a busy professional would scan. See the actual output:

> *"10 articles cover Genetic Predisposition & Familial Risk, Somatic Mutations & Tumor Genomics, Biomarkers & Diagnostics, Reviews, Meta-Analyses & Guidelines, and Case Reports & Small Case Series. The articles in Genetic Predisposition & Familial Risk quantify prevalence of actionable hereditary variants, expand candidate predisposition genes, and provide time-dependent modeling..."*

Nobody reads this. The SME is manually creating highlights like these instead:

> *"Better Tools to Diagnose Cancer from Small Samples — New molecular tests make cancer diagnosis more accurate with less tissue (Davidson, 2026)"*

### 1.2 Semantic filter (article scoring)

**Pipeline stage:** `_stage_semantic_filter` in `pipeline_service.py:592`  
**Core logic:** `_apply_semantic_filter()` in `pipeline_service.py:1420`  
**LLM system prompt:** Generic scoring rubric in `ai_evaluation_service.py:72` (score + confidence + reasoning)

The filter prompt is dynamically built per article:
```
## Article
Title: {title}
Abstract: {abstract}
AI Summary: {summary}
Journal: {journal}
Authors: {authors}

## Task
{filter_criteria}      ← user-defined criteria text from BroadQuery.semantic_filter.criteria

Score from 0.0 to 1.0.
```

**Outputs per article (on `wip_articles`):**
- `filter_score` (float 0.0–1.0)
- `filter_score_reason` (text — the LLM's reasoning, typically 2–4 sentences)
- `passed_semantic_filter` (bool — `filter_score >= threshold`)

**Key detail:** `filter_score` is **directly copied** to `relevance_score` on `ReportArticleAssociation` when the report is created (`pipeline_service.py:1179`). No re-evaluation happens.

### 1.3 Article ranking

Article `ranking` is assigned by enumeration order from `get_included_articles()`, which has **no ORDER BY** — ranking is effectively insertion order. Rankings are editable during curation. In practice, the produced rankings loosely follow retrieval order, not score order.

### 1.4 Other per-article data available at highlight-selection time

| Field | Table | Content |
|-------|-------|---------|
| `ai_summary` | `report_article_associations` | 2–4 sentence technical summary |
| `filter_score_reason` | `wip_articles` | Why the filter scored this article as relevant |
| `stance_analysis` | `assoc.ai_enrichments` | Litigation stance classification + analysis |
| `presentation_categories` | `report_article_associations` | Category IDs the article belongs to |
| `abstract` | `articles` | Full PubMed abstract |
| `title`, `authors`, `journal`, `pub_year/month/day` | `articles` | Metadata |

### 1.5 Category summaries

**Pipeline stage:** `_stage_generate_category_summaries` in `pipeline_service.py:952`  
**Builder:** `build_category_summary_items()` in `report_summary_service.py:469`

Each category summary is a 150–250 word prose paragraph generated from the articles in that category + their AI summaries. These run **before** the executive summary, and the exec summary uses them as input. Category summaries remain useful for context but are not the right format for scan-friendly highlights.

### 1.6 Prompt customization

All three prompt types (article, category, executive) support custom prompts via `ResearchStream.enrichment_config`, tested through the prompt testing UI. Any new "highlights" prompt type should follow this same pattern.

---

## 2. What the SME Is Actually Doing (Data Analysis)

We examined 3 weeks of approved weekly reports (reports 135, 138, 139) from the "Asbestos and Talc Litigation" stream. The SME selects exactly 5 highlights per weekly report. Here is what the prod data shows:

### 2.1 Selection patterns

**Score floor:** Every selected article has `filter_score >= 0.80`. No exceptions across 15 picks.

**Rank is not the criterion.** The SME skips rank 1 in 2 of 3 reports (when rank 1 is a broad narrative review). Picks come from ranks 1–7, with most articles in the rank 2–7 range.

**Category diversity is enforced.** Each set of 5 picks spans at least 3 distinct presentation categories. The SME never picks 3+ articles from the same category.

**What gets picked:**
- Articles with a **concrete quantified finding** (a percentage, cohort size, projection year, death count)
- **New methods** with practical application (satellite detection of asbestos roofs)
- **Novel genetic/molecular findings** (new predisposition gene, new diagnostic marker)
- **Case reports with striking demographics** (21-year-old with cancer, rare presentation)
- **Population-level burden/risk studies** with clear numbers

**What gets skipped:**
- Narrative reviews or "update on" papers with no new data
- Methodology papers (statistical modeling techniques)
- Corrections, errata, editor replies, retractions
- QoL/outcome papers without a causation angle
- Niche pathology findings that don't generalize

**Stance balance:** Not forced, but naturally varies. Week 1: all 5 pro-defense. Week 2: 3 pro-defense + 2 pro-plaintiff. The SME takes pro-plaintiff items when the finding is strong and newsworthy. Stance doesn't gate selection.

### 2.2 Blurb writing patterns

Each highlight has three parts:

**`[Plain-English Headline] — [One-sentence takeaway] (Article identifier)`**

The **headline** and **takeaway** are generated content. The **article identifier** is metadata that lets the reader locate the source. The SME currently uses `(AuthorSurname, Year)` as the identifier, but since all articles in a weekly report share the same publication year, year adds no discriminating value. The identifier needs to be richer — see section 3.1 for the proposed format.

Consistent rules for headline + takeaway:
1. Headline is 5–9 words at ~8th-grade reading level
2. All domain jargon is replaced with plain-language equivalents
3. The headline leads with the finding, not the method
4. The takeaway includes one concrete number from the abstract when available
5. Tone is neutral/journalistic — never mentions litigation stance

Examples from prod (with current identifier format):

| Original title | SME blurb |
|---|---|
| "Recently identified diagnostic markers in effusion cytology" | **Better Tools to Diagnose Cancer from Small Samples** — New molecular tests make cancer diagnosis more accurate with less tissue (Davidson, 2026) |
| "Modelled effect on mesothelioma mortality of the asbestos ban in Italy and the subsequent phases of exposure" | **Italy's Asbestos Ban Prevented Thousands of Deaths** — National ban avoided up to 22,000 mesothelioma deaths while construction exposure patterns shifted (Marinaccio, 2026) |
| "Satellite-based detection of asbestos-cement roofs using WorldView-3 VNIR data: An affordable evaluation tool for sustainable management of hazardous building infrastructure" | **Satellite Technology Detects Asbestos Roofs in Cities** — New imaging method identifies hazardous building materials for safer urban planning (Saba, 2026) |

---

## 3. What Needs to Change

### 3.1 New pipeline output: highlights (replaces executive summary)

The `report.enrichments["executive_summary"]` field gets replaced with `report.enrichments["highlights"]` — a JSON list of 5 highlight objects:

```json
[
  {
    "article_id": 1234,
    "pmid": "41961745",
    "headline": "Better Tools to Diagnose Cancer from Small Samples",
    "takeaway": "New molecular tests make cancer diagnosis more accurate with less tissue",
    "article_ref": {
      "first_author": "Davidson",
      "title": "Recently identified diagnostic markers in effusion cytology.",
      "journal": "Acta cytologica",
      "pub_date": "2026-03"
    },
    "salience_score": 0.90,
    "filter_score": 0.80,
    "category_id": "biomarkers-diagnostics"
  },
  ...
]
```

The `article_ref` block is the **article identifier** — the structured metadata that lets a reader or downstream consumer locate the source. It includes first author, original title, journal, and the most precise publication date available (YYYY, YYYY-MM, or YYYY-MM-DD depending on what PubMed provides). Rendering is up to each consumer:

- **Email:** "Davidson — *Acta cytologica*, Mar 2026"
- **Reports page:** Clickable link to the article detail view
- **Chat tool:** "PMID 41961745 — Davidson et al., Acta cytologica"

This is structured data, not prose — each surface formats it for its own context.

### 3.2 Relevance vs. importance: two distinct evaluations

The current system has one evaluation axis: **relevance** ("does this article belong in this research stream?"). That's the semantic filter. We need a second axis: **importance** ("among articles that are relevant, which ones are most worth calling out to a reader?").

These are different questions:

| | Relevance (semantic filter) | Importance (highlight selection) |
|---|---|---|
| **Question** | "Is this article about topics this stream covers?" | "Would a busy reader want to know about this specific article?" |
| **Scores it assigns** | `filter_score` (0.0–1.0) | `salience_score` (0.0–1.0) — new |
| **What drives a high score** | Topical match to stream criteria | Novel concrete finding, practical application, striking result, quantified impact |
| **What drives a low score** | Off-topic, tangential, wrong disease area | Broad narrative review, incremental methodology, niche pathology, corrections/errata |
| **When it runs** | Early — on ALL candidate articles, before report creation | Late — only on articles that already passed the filter and made it into the report |
| **Population** | 50–200 candidates per retrieval | 10–25 articles in the report |

An article can be highly relevant but low importance (a correction notice about an asbestos study: topically on-point, but not highlight-worthy). Conversely, an article with moderate relevance but extraordinary importance would have already been let through by the filter threshold.

**The shared rubric.** Even though relevance and importance are distinct, both evaluations should draw from a **consistent rubric** — the stream's criteria language, its domain vocabulary, and its definition of what matters. Currently the semantic filter criteria is a free-text string per query (e.g., `BroadQuery.semantic_filter.criteria`). The importance evaluation should reference or extend this same criteria text, not invent its own from scratch. This means:

- The `filter_criteria` text (or a distillation of it) should be available as an input to the importance-scoring prompt
- Both prompts should use the same domain-specific vocabulary for concepts like "causation", "exposure assessment", "genetic predisposition", "differential diagnosis"
- If the stream owner updates the filter criteria, the importance rubric should reflect those changes

### 3.3 Input dependency graph

The pipeline stages build up information incrementally. Here is what is available at each point and what feeds into what:

```
STAGE 1: Retrieval
  Produces → raw article metadata
  ┌─────────────────────────────────────────────────┐
  │ INITIAL INPUTS (from PubMed / web sources)      │
  │                                                   │
  │  article.title                                    │
  │  article.abstract                                 │
  │  article.authors                                  │
  │  article.journal                                  │
  │  article.pub_year / pub_month / pub_day           │
  │  article.pmid / doi                               │
  │                                                   │
  │ STREAM CONTEXT (from configuration)               │
  │                                                   │
  │  stream.purpose                                   │
  │  stream.filter_criteria (per BroadQuery)          │
  │  stream.presentation_categories (definitions)     │
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 2: Deduplication
  (no new data — just marks duplicates)
                         │
                         ▼
STAGE 3: Semantic Filter ← uses: title, abstract, journal, authors, filter_criteria
  Produces → per-article:
  ┌─────────────────────────────────────────────────┐
  │  wip.filter_score           (float 0.0–1.0)     │  ← RELEVANCE score
  │  wip.filter_score_reason    (text, 2-4 sentences)│  ← richest "why it matters" signal
  │  wip.passed_semantic_filter (bool)               │
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 4: Report Creation
  (creates Report + ReportArticleAssociations;
   copies filter_score → relevance_score,
   filter_score_reason → relevance_rationale)
                         │
                         ▼
STAGE 5: Article Summaries ← uses: title, abstract, authors, journal, pub_date, filter_reason, stream context
  Produces → per-article:
  ┌─────────────────────────────────────────────────┐
  │  assoc.ai_summary           (text, 2-4 sentences)│
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 6: Stance Analysis ← uses: title, abstract, ai_summary, authors, journal, pub_date, stream context
  Produces → per-article:
  ┌─────────────────────────────────────────────────┐
  │  assoc.ai_enrichments.stance_analysis            │
  │    .stance       (enum: pro-defense, pro-plaintiff, neutral, mixed, unclear)
  │    .confidence   (float 0.0–1.0)                 │
  │    .analysis     (text, detailed reasoning)       │
  │    .key_factors  (list of strings)                │
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 7: Categorization ← uses: title, abstract, ai_summary, category definitions
  Produces → per-article:
  ┌─────────────────────────────────────────────────┐
  │  assoc.presentation_categories  (list of IDs)    │
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 8: Category Summaries ← uses: articles grouped by category, ai_summaries, stream context
  Produces → per-category:
  ┌─────────────────────────────────────────────────┐
  │  enrichments["category_summaries"][cat_id]  (text)│
  └──────────────────────┬──────────────────────────┘
                         │
                         ▼
STAGE 9 (NEW): Highlight Selection + Blurb Generation
  ALL of the above is available as input.
```

**What the highlights function should be a function of:**

The `salience_score` for each article should be derived from:

| Input | Why it matters for importance | Available from |
|-------|------------------------------|----------------|
| `filter_score_reason` | The richest existing signal — explains why this article is relevant in the stream's domain. Contains keywords like "causation", "novel", "quantified", "directly usable" that correlate with what the SME picks. | Stage 3 (semantic filter) |
| `filter_criteria` | The stream-level rubric that defines what matters. Grounds the importance evaluation in the same language as relevance. | Stream config |
| `article.title` | Reveals study type (review vs. original research vs. case report) and whether the finding is concrete. | Stage 1 (retrieval) |
| `article.abstract` | Contains the actual findings, numbers, methods, conclusions. | Stage 1 (retrieval) |
| `assoc.ai_summary` | Condensed version of the article — helps the LLM focus on key contributions. | Stage 5 |
| `assoc.presentation_categories` | Needed for diversity enforcement (algorithmic, not LLM). | Stage 7 |
| `stream.purpose` | Frames what the audience cares about. | Stream config |

Inputs that are **available but should NOT drive importance scoring:**

| Input | Why not |
|-------|---------|
| `stance_analysis` | Stance is relevant for context but should not make an article more or less important. Important pro-plaintiff and pro-defense articles should both surface. |
| `category_summaries` | These summarize groups; they don't help evaluate individual articles. |
| `filter_score` (the number) | The numeric score is too coarse (most articles cluster at 0.80–0.85). The `filter_score_reason` text is far more informative. |

The **headline + takeaway** (blurb generation, separate from selection) should be a function of:
- `article.title` + `article.abstract` — the raw material to rewrite
- `filter_score_reason` — the "why it matters" framing
- `opinionated_summary` — signals which finding to emphasize in the headline (the blurb adopts the *emphasis*, not the *tone*)
- `stream.purpose` — so the blurb is stream-aware
- `article_ref` metadata — for the identifier line

### 3.4 Highlight selection: combined vs. separate from semantic filter

**Key design question:** Can we score importance *during* the existing semantic filter, or does it need to be a separate pass?

Arguments for **combined** (add importance signals to the filter prompt):
- Same LLM call, same inputs, no extra API cost
- The filter already reads title + abstract and reasons about relevance
- Could add a second output field like `salience_score` + `importance_reason`
- Ensures the rubric is literally the same prompt, not just "consistent"

Arguments for **separate** (new stage after all enrichments):
- Importance benefits from inputs the filter doesn't have: `ai_summary` is the most significant — it's a distilled version of the article created after filtering
- Keeps the filter focused on pass/fail (one job per stage)
- The filter runs on ALL candidates (50–200); importance scoring only needs the ~10–25 that passed — different cost profile, can use a more capable model
- Allows iteration on the importance prompt without risking filter regressions

**Regardless of which approach, the shared rubric must be enforced.** If separate, the importance prompt should receive the `filter_criteria` text as context and its system prompt should reference the same evaluation dimensions. The two prompts don't need to be identical, but they should speak the same language about what matters.

**Recommendation:** Separate stage, for the `ai_summary` access and the decoupled iteration. But the importance prompt's system message should explicitly include the stream's `filter_criteria` as a section header (e.g., "## Stream Relevance Criteria") so that importance is always grounded in the same domain rubric.

### 3.5 Algorithmic selection (Step B — after importance scoring)

After scoring, apply algorithmic selection (pure logic, no LLM call):
1. Hard filter: `filter_score >= 0.80`, exclude corrections/errata/retractions (title regex)
2. Rank by `salience_score` descending
3. Greedy pick: take the top scorer, then for each subsequent candidate, apply a penalty if it shares a `presentation_category` with an already-selected article (max 2 per category)
4. Stop at 5
5. Verify the final set spans >= 3 distinct categories

### 3.6 Highlight blurb generation

For each of the 5 selected articles, generate the headline + takeaway. Single LLM call (batch of 5 items). The article identifier (`article_ref`) is assembled from metadata — no LLM needed for that part.

**Inputs per item (for LLM):**
- `article.title` — the raw material to rewrite
- `article.abstract` — contains the findings and numbers
- `wip.filter_score_reason` — provides the "why it matters" framing
- `opinionated_summary` — signals which finding to lead with in the headline (the blurb uses the emphasis direction, not the litigation tone)
- `stream.purpose` — so the blurb is stream-aware

**Inputs for article identifier (assembled, not generated):**
- `article.authors[0]` → first author surname
- `article.title` → original title (verbatim)
- `article.journal` → journal name
- `article.pub_year / pub_month / pub_day` → most precise date available

**Jargon substitution list** (embed in system prompt or provide as reference):
- BAP1, BRCA1/2, PALB2 → "inherited genetic defect" or "gene"
- HRD → "DNA repair problems"
- Mendelian randomization → "genetic study"
- chrysotile → "asbestos" (when used as shorthand)
- salpingectomy/oophorectomy → "preventive surgery"
- germline → "inherited"
- somatic → "tumor-specific"
- cytology/pathology → "lab testing" or "tissue analysis"
- in vitro → "in lab experiments"

**LLM output schema:**
```json
{
  "headline": "5-9 words, plain English, finding-first",
  "takeaway": "10-20 words, one concrete number if available, neutral tone"
}
```

The `article_ref` is assembled from metadata and stored alongside:
```json
{
  "first_author": "Davidson",
  "title": "Recently identified diagnostic markers in effusion cytology.",
  "journal": "Acta cytologica",
  "pub_date": "2026-03"
}
```

### 3.7 Prompt customization for highlights

Follow the existing pattern: add two new prompt types to `ReportSummaryService`:

1. **`highlight_selection`** — system + user prompt for scoring importance
   - Slugs: `{article.title}`, `{article.abstract}`, `{article.filter_reason}`, `{article.summary}`, `{stream.purpose}`, `{stream.filter_criteria}`
   - Note: `{stream.filter_criteria}` is new — it exposes the relevance rubric so the importance prompt can ground itself in the same language

2. **`highlight_blurb`** — system + user prompt for headline + takeaway generation
   - Slugs: `{article.title}`, `{article.abstract}`, `{article.filter_reason}`, `{article.opinionated_summary}`, `{stream.purpose}`

Both should be customizable via `enrichment_config` on the stream, same as existing prompt types.

### 3.8 Storage and schema changes

- `report.enrichments["highlights"]` — new key, JSON list of highlight objects (structured above)
- `report.enrichments["executive_summary"]` — **keep for backward compatibility** during transition; stop generating new ones once highlights are live
- `report.original_enrichments` — already captures original for curation comparison; works as-is
- Consider adding `highlight_score` (float) and `highlight_reason` (text) to `ReportArticleAssociation` or storing on the enrichments JSON — lightweight, avoids schema migration

### 3.9 Downstream consumers that need updating

| Consumer | Current field | Change needed |
|----------|--------------|---------------|
| Reports page (frontend) | `enrichments.executive_summary` | Render highlights list instead of prose block |
| Email template | `enrichments.executive_summary` | Already has a highlights section in the template; wire to new data |
| Chat tool `get_report_summary` | `report.key_highlights` + `enrichments.executive_summary` | Return `enrichments.highlights` |
| Curation UI | Regenerate exec summary button | Regenerate highlights button (re-run selection + blurb generation) |
| Prompt testing UI | Tests exec summary prompt | Add highlight_selection + highlight_blurb prompt types |

### 3.10 What stays the same

- **Semantic filter** — no changes to the filter stage, its prompts, or its outputs. The `filter_score` and `filter_score_reason` remain the primary inputs to highlight selection, consumed downstream.
- **Category summaries** — keep generating them. They provide context for the highlight selection prompt and remain useful on the reports page.
- **Article AI summaries** — keep generating them. They feed into highlight selection scoring.
- **Stance analysis** — keep generating it. It provides context for highlight selection (but is never surfaced in the public blurb).
- **Prompt customization infrastructure** — reuse the existing `enrichment_config` pattern, slug system, and prompt testing flow.

---

## 4. Open Questions

1. **Article identifier format.** The current SME format `(AuthorSurname, Year)` is weak — year is always the same within a weekly report. The proposed `article_ref` (first author + title + journal + date) is richer but may be too long for inline display. Options to evaluate:
   - `AuthorSurname — Journal, Mon YYYY` (compact, differentiating)
   - `AuthorSurname — "Abbreviated title...", Journal` (most informative)
   - Clickable PMID link in web contexts, with author+journal as fallback in email/print
   - Let each consumer choose from the structured `article_ref` block

2. **Should the highlight count (5) be configurable per stream?** The SME consistently picks 5 for weekly reports. Backfill reports (20+ articles) might warrant more. Consider making it configurable with a default of 5.

3. **Curation workflow for highlights.** Can the curator reorder, swap, or edit individual highlight blurbs? The current curation flow supports editing the exec summary as free text. Structured highlights need a different UX (drag-to-reorder, edit-in-place per blurb, swap article).

4. **Regeneration scope.** If a curator hides an article that was a highlight, should highlights auto-regenerate? Or require manual re-generation?

5. **Report.key_highlights field.** This JSON column exists on the `reports` table but is currently always empty `[]`. Should we use it instead of `enrichments["highlights"]`? Using the dedicated column is cleaner; using enrichments is more consistent with exec_summary/category_summaries.

6. **Transition plan.** Do we generate both exec summary and highlights during a transition period? Or hard-switch?

7. **How exactly to formalize the relevance/importance distinction.** We know they're different axes (section 3.2), but the boundary needs sharpening. Is importance purely "novelty + concreteness + impact"? Or does the stream owner need to define what "important" means for their audience (e.g., a litigation stream might weight "directly usable by counsel" differently than a clinical stream)? If so, the importance rubric may need its own configurable criteria text, parallel to `filter_criteria`.
