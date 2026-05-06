# Highlights Pipeline — Work Plan

## Goal

Add 4 new prompt types to the existing prompt management system and wire them into the pipeline, following the dependency chain from the design spec. Replace the executive summary with structured highlights.

## What Exists (reuse as-is)

- **Prompt infrastructure**: `ReportSummaryService` with `DEFAULT_PROMPTS`, `PROMPT_SLUGS`, `_get_prompts()`, custom prompt support via `EnrichmentConfig`
- **Prompt testing**: `/api/prompt-testing` endpoints + `PromptTestingService` + frontend `ContentEnrichmentForm.tsx`
- **Pipeline stages**: `PipelineService._stage_*` pattern with `PipelineContext`, status yielding, and commit-per-stage
- **Existing prompts already in the chain**: `article_summary` (neutral summary), stance analysis (via `ArticleAnalysisService`), semantic filter / `filter_criteria` (via `AIEvaluationService.score()`)
- **Frontend prompt UI**: `ContentEnrichmentForm.tsx` with tabs for each prompt type, slug reference panel, test/results pane

## New Prompt Types to Add

These are the NEW prompts. Steps 1–3 already exist in the pipeline (summary, stance, filter criteria).

| # | Prompt Type | Inputs (slugs) | Output | Response Format |
|---|-------------|-----------------|--------|-----------------|
| 4a | `opinionated_summary` | `{stance_analysis}`, `{relevance_reason}` | Opinionated AI Summary (text) | Text |
| 4b | `salience_score` | `{relevance_reason}`, `{stance}`, `{stance_confidence}` | Salience score + reason | Structured JSON |
| 6 | `highlight_blurb` | `{opinionated_summary}`, `{relevance_reason}` | Headline + takeaway | Structured JSON |

Note: Step 5 (top-5 selection) is algorithmic, no prompt needed.

## Tasks

### Phase 1: Backend prompt infrastructure

1. **Add default prompts + slugs** in `report_summary_service.py`
   - Add `opinionated_summary`, `salience_score`, `highlight_blurb` to `DEFAULT_PROMPTS`
   - Add corresponding entries to `PROMPT_SLUGS`
   - Add generate methods: `generate_opinionated_summary()`, `generate_salience_score()`, `generate_highlight_blurb()`
   - Add builder methods: `build_opinionated_summary_items()`, `build_salience_items()`, `build_highlight_blurb_items()`

2. **Add response schemas** for structured outputs
   - `salience_score`: `{ score: number, reason: string }`
   - `highlight_blurb`: `{ headline: string, takeaway: string }`

3. **Update `EnrichmentConfig` schema** in `schemas/research_stream.py`
   - Add the new prompt types to the docstring and allowed keys

### Phase 2: Pipeline stages

4. **Add `_stage_generate_opinionated_summaries()`** in `pipeline_service.py`
   - Runs after stance analysis + categorization (needs stance + relevance reason)
   - Stores result on `assoc.ai_enrichments["opinionated_summary"]` or a new field

5. **Add `_stage_salience_scoring()`** in `pipeline_service.py`
   - Runs after opinionated summaries
   - Stores `salience_score` + `salience_reason` per article

6. **Add `_stage_generate_highlights()`** in `pipeline_service.py`
   - Step A: Algorithmic top-5 selection from salience scores + category diversity
   - Step B: Generate blurbs for selected articles
   - Stores result in `report.enrichments["highlights"]` as structured JSON list

7. **Wire new stages into `run_pipeline()`**
   - Insert after `_stage_stance_analysis`, before/replacing `_stage_generate_executive_summary`

### Phase 3: Storage

8. **Decide storage for new per-article fields**
   - Option A: Add `salience_score`, `salience_reason`, `opinionated_summary` to `ReportArticleAssociation` (migration needed)
   - Option B: Store in `assoc.ai_enrichments` JSON (no migration, less queryable)
   - Recommendation: Use `ai_enrichments` JSON for the POC, migrate to columns later if needed

9. **Define highlights output schema** for `report.enrichments["highlights"]`
   - List of `{ article_id, pmid, headline, takeaway, article_ref: { first_author, title, journal, pub_date }, salience_score, category_id }`

### Phase 4: Prompt testing + API

10. **Extend prompt testing service** in `prompt_testing_service.py`
    - Add `test_opinionated_summary_prompt()`, `test_salience_prompt()`, `test_highlight_blurb_prompt()`
    - Each builds items from a real report and calls the corresponding generate method

11. **Extend prompt testing API** in `routers/prompt_testing.py`
    - Add endpoints for the 3 new prompt types
    - Add request/response schemas

12. **Add curation regeneration endpoints** in `routers/curation.py`
    - `POST /reports/{report_id}/regenerate/highlights` — re-runs selection + blurb generation
    - `POST /reports/{report_id}/regenerate/opinionated-summary/{article_id}` — re-runs single article

### Phase 5: Frontend

13. **Extend `ContentEnrichmentForm.tsx`**
    - Add tabs for the 3 new prompt types alongside existing executive/category/article tabs
    - Each tab shows system prompt + user prompt template editors, slug reference, test button
    - Reuses existing test/results infrastructure

14. **Update reports page to render highlights**
    - Replace executive summary prose block with structured highlights list
    - Each highlight: headline, takeaway, article link, author/journal/date

15. **Update curation UI**
    - Add "Regenerate Highlights" button (replaces "Regenerate Executive Summary")
    - Allow editing individual blurbs inline

### Phase 6: Cleanup

16. **Deprecate executive summary generation**
    - Stop generating new exec summaries once highlights are live
    - Keep rendering existing ones for old reports
    - Remove exec summary tab from enrichment form (or mark deprecated)

## Suggested Build Order

Start with phases 1–2 (backend prompts + pipeline) so we can test the chain end-to-end via the existing pipeline. Then phase 3 (storage). Then phases 4–5 (testing UI + reports UI) in parallel. Phase 6 last.

## Open Decisions (need your input)

- **Storage**: `ai_enrichments` JSON vs. new columns for salience/opinionated summary?
- **Existing exec summary**: deprecate immediately or keep generating both during transition?
- **Highlight count**: hardcode 5 or make configurable per stream?
