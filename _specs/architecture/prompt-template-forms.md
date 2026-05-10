# Prompt-Template Forms — Standard Practice & Categorize Audit

## Purpose

Knowledge Horizon has several stream-configuration screens that let a user
customize an LLM prompt. They all edit the same underlying shape
(`PromptTemplate { system_prompt, user_prompt_template }`) and they should
all present the same UX so users learn the pattern once.

This document is the source of truth for that pattern, and audits the current
**Categorize** form (`CategorizationPromptForm.tsx`) against it.

The three reference forms today:

| Form | File | Edits |
|------|------|-------|
| **Synthesize / Enrichment** | `frontend/src/components/stream/ContentEnrichmentForm.tsx` | `enrichment_config.prompts[*]` (article_summary, stance_analysis, salience_score, opinionated_summary, highlight_blurb) |
| **Semantic Filter** | `frontend/src/components/stream/SemanticFilterForm.tsx` | `retrieval_config.broad_search.queries[i].semantic_filter.prompt` (per-query) |
| **Categorize** | `frontend/src/components/stream/CategorizationPromptForm.tsx` | `presentation_config.categorization_prompt` (single, stream-level) |

---

## What a prompt-template form is for

A user edits two things:

1. **System prompt** — the role / criteria. Static. No slugs.
2. **User prompt template** — the per-item rendering. Has `{slug}`
   placeholders that the backend substitutes with article fields at run
   time.

Plus they need to know:

3. **What slugs are available** for that prompt type.
4. **What output structure** the LLM is contracted to return.
5. **Whether their edits will work** before saving — so they need to test
   on a real article using the model that production will use.

The standard form covers all five.

---

## Top-level layout

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Header: title · status badges · [Discard] · [Reset] · [Save] · [⛶]          │
├──────────┬─────────────────────────────────────────┬───────────────────────┤
│  Slugs   │ Tabs (synthesize only)                  │ Test results pane     │
│  pane    │                                         │                       │
│ (collap. │ System prompt                           │ (collapsed/side/full) │
│  w-64)   │ ┌────────────────────────────────────┐  │                       │
│          │ └────────────────────────────────────┘  │ Header: title +       │
│  • slug1 │                                         │   ◀ X / Y ▶ +         │
│  • slug2 │ User prompt template          [Reset]   │   🗑 + ⛶ + ✕          │
│  ...     │ ┌────────────────────────────────────┐  │                       │
│ ─────    │ │                                    │  │ Body:                 │
│ Output   │ └────────────────────────────────────┘  │  • article identity   │
│ Format   │                                         │  • output values      │
│ value:.. │ Test panel ── 4 rows (see below) ───── │  • reasoning          │
│ conf:..  │                                         │  • rendered prompts   │
│          │ [Run Test]                              │                       │
└──────────┴─────────────────────────────────────────┴───────────────────────┘
```

Outer wrapper:
```tsx
const wrapperClass = isMaximized
    ? "fixed inset-0 z-50 bg-white dark:bg-gray-900 p-6"
    : "h-full";
```

---

## 1. Header

The header is a single horizontal row at the top, **flex-shrink-0**, with
items in this exact order:

| Slot | Element | Required? | Notes |
|------|---------|-----------|-------|
| 1 | Title + icon (e.g. `<SparklesIcon /> Content Enrichment`) | required | |
| 2 | Subtitle (one short sentence) | optional | |
| 3 | "Using default" badge (`CheckIcon`, green) | required | Shown when current prompt deep-equals the default for this prompt type. |
| 4 | "Unsaved changes" badge (`ExclamationTriangleIcon`, amber) | required | Shown when `prompt !== savedPrompt`. |
| 5 | **Discard Changes** button | required | Reverts to last saved. Shown only when `hasChanges`. Outline style. |
| 6 | **Reset to Default** button | required | Opens confirmation dialog. Disabled when already at default. Outline style. |
| 7 | **Save** / **Save Changes** button | required | Disabled when `!hasChanges`. Filled blue. Shows `ArrowPathIcon` spinner + "Saving..." while in flight. |
| 8 | **Maximize toggle** (`ArrowsPointingOutIcon` ↔ `ArrowsPointingInIcon`) | required | Far right. See §6. |

**Filter exception:** `SemanticFilterForm` is embedded inside the parent stream
editor's save flow, so it does not own slots 5/6/7 — saves go through the
parent. This is acceptable; it must still expose slots 1, 3, 4, 8.

---

## 2. Slug reference pane (left column)

- **Width**: `w-64` expanded; `w-8` collapsed (single chevron button).
- **Toggle**: `ChevronLeftIcon` to collapse, `ChevronRightIcon` to expand.
- **Header row**: "Available Slugs" label + collapse button.
- **Slug list**: each entry shows
  - the slug token in monospace
  - a one-line description
  - a `ClipboardDocumentIcon` (hidden until row hover) that turns into a
    green check when copied
- **Click anywhere on a row** copies the slug. Brief 1.2-2 s feedback.
- **Footer text**: "Click any slug to copy. Drop them into the User prompt
  template below."

### 2a. Output Format card (REQUIRED, inside the slug pane below the slugs)

This is the contract for what the LLM must return. It is **mandatory** —
the user editing the prompt has no other on-screen indication of the
expected output shape.

Format:

```
OUTPUT FORMAT
    field_name:  type or enum
    field_name:  type
    ...

    <one-line note about how the result is interpreted>
```

Conventions in use:

| Prompt type | Output Format card content |
|-------------|---------------------------|
| `semantic_filter` | `value: 0.0-1.0` · `confidence: 0.0-1.0` · `reasoning: text` · note: "Article passes when value ≥ threshold." |
| `categorization` | `category_id: string \| null` · note: "null is allowed when no category fits." |
| `article_summary`, `opinionated_summary` | `Plain text (2-4 sentences)` |
| `stance_analysis` | `stance: pro-defense \| pro-plaintiff \| neutral \| mixed \| unclear` · `confidence: 0.0-1.0` · `analysis: text` · `key_factors: string[]` · `relevant_quotes: string[]` |
| `salience_score` | `score: 0.0-1.0` · `reason: text` |
| `highlight_blurb` | `headline: 5-9 words, plain English` · `takeaway: 10-20 words` |

The card uses `text-[10px]` monospace for the field rows and a small note
underneath.

---

## 3. Prompt editors (center column)

- **System Prompt**: fixed-height `<textarea>`, ~6-10 rows, monospace,
  `resize-y`. Inline label only — no Reset link in this field (system
  prompts almost always need to be customized).
- **User Prompt Template**: `flex-1` `<textarea>` that grows to fill
  remaining height, monospace, `resize-y`.
  - Label has a small **"Reset to default"** link in the top-right when the
    value is overridden.
  - Placeholder shows the default scaffold so users can see what it looks
    like before deciding to override.
- **Helper text under each**: one short line explaining the field's role.
  System prompt: "The scoring criteria the LLM applies to every article
  (does not use slugs)." User template: "How each article is rendered to
  the model. Use slugs from the panel."

---

## 4. Test panel (REQUIRED — this is the part that was under-specified)

The test panel sits below the prompt editors in the center column. It is
**always single-article** — bulk testing is a separate flow (see §7).

**Identity**: header `<h4>` with `BeakerIcon` (blue) + the text "Test
Prompt". The `BeakerIcon` is the same color and size everywhere so users
recognize the test panel at a glance.

The panel has **four rows**, in this order:

### Row 1 — Data source

A radio group with two options:

| Option | When to show | Behavior |
|--------|--------------|----------|
| **From Report** | always | Reveals Row 2a controls. |
| **From JSON** | optional, omit when not useful (e.g. filter form) | Reveals Row 2b textarea. |

The radio uses inline labels: `From Report` and `From JSON`.

### Row 2a — Report → Article picker (when "From Report")

Three controls, left-aligned, in this order:

1. **Report selector** — `<select>` of reports for this stream, sorted
   newest first. Auto-select the most recent on mount. `min-w-48`.
2. **Category selector** *(synthesize only — when the prompt is
   category-scoped)* — `<select>` populated from the selected report's
   categories.
3. **Article picker** — one of:
   - a `<select>` listing the articles by title (preferred), or
   - a status-bracketed `<select>` like `[PASS 0.85] Article title…`
     (filter form), which shows the original pipeline result for context.
   - A bare `<input type="number">` ("Article #") is **not acceptable** —
     users cannot recognize an article by index alone.

When no report is loaded, all three controls show "No reports available"
or are disabled.

### Row 2b — JSON paste (when "From JSON")

A single multi-line `<textarea rows={4}>` with a placeholder showing the
expected JSON shape, e.g.:

```
{"title": "...", "abstract": "...", "journal": "...",
 "publication_date": "Jan 2024", "categories_json": "[...]"}
```

Forms that don't support JSON mode omit Row 1's "From JSON" radio entirely.

### Row 3 — Model selection (REQUIRED on every form)

This row is the most important and the most under-specified before this
revision. It has two states.

**State A — Use stream model (default, checked):**

A single inline checkbox + readout:

```
☑ Use stream model  (claude-sonnet-4-6)
```

The `(model_id)` suffix in muted gray reads from
`stream.llm_config[<this prompt type>].model_id`. If the stream has no
config for this prompt type, show `(default)`.

**Why this is required:** the user must know which model is about to run.
A test that silently uses a different model than production is misleading.

**State B — Custom model (checkbox unchecked):**

The checkbox unchecks, revealing a left-bordered cluster of controls:

| Control | Type | Purpose |
|---------|------|---------|
| Model | `<select>` populated from `llmApi.getModels()` | Pick a different model for this test only. |
| Reasoning Effort | `<select>` with `minimal / low / medium / high` | **Only when** `selected_model.supports_reasoning_effort === true`. Sets `reasoning_effort` on the request, clears `temperature`. |
| Temperature | `<input type="number" min={0} max={2} step={0.1}>` | **Only when** the selected model does not support reasoning effort. Sets `temperature`, clears `reasoning_effort`. |
| Max tokens | `<input type="number" min={1} max={16000} placeholder="Max tokens">` | Optional override. |

Reasoning Effort and Temperature are **mutually exclusive** — picking one
clears the other in the request payload, because some backends reject
both together.

**Default model config**: `{ ...DEFAULT_MODEL_CONFIG }` from
`frontend/src/types`.

### Row 4 — Run Test button

Right-aligned at the end of Row 3 (so Row 3 is `flex justify-between`):

- Label: **Run Test** with a `BeakerIcon` (h-4 w-4), filled green or blue.
- Disabled while `isTesting`. Shows `ArrowPathIcon` spinner + "Testing..."
  while in flight.
- On click: build the request, POST to the prompt-testing endpoint, push
  the result into history (see §5), and auto-open the results pane to
  `side` if it was collapsed.

### Test request payload (uniform across forms)

```jsonc
{
  "prompt": { "system_prompt": "...", "user_prompt_template": "..." },
  "article": { /* canonical article fields */ },
  "llm_config": {
    "model_id": "claude-sonnet-4-6",
    "reasoning_effort": "medium",   // OR temperature, never both
    "max_tokens": 4096
  }
}
```

When "Use stream model" is checked, `llm_config` is the stream's stage
config copied verbatim. When unchecked, it's `customModelConfig` (after
the reasoning_effort/temperature exclusion rule).

---

## 5. Three-mode results pane (right column)

The mode is held in a single state variable:

```ts
type ResultsPaneMode = 'collapsed' | 'side' | 'full';
const [resultsPaneMode, setResultsPaneMode] = useState<ResultsPaneMode>('collapsed');
```

### `collapsed`

A single thin tab on the right edge:

```tsx
<button className="w-8 h-12 bg-gray-200 ... rounded-l-lg ...">
    <ChevronLeftIcon className="h-5 w-5" />
</button>
```

Clicking sets the mode to `side`.

### `side`

Fixed-width right column:
- `w-96` when not maximized
- `w-[700px]` when maximized

Header row contains, in order:

1. `DocumentTextIcon` (green, `h-4 w-4`)
2. "Test Results" label
3. **History nav** (only when `history.length > 0`):
   `◀  X / Y  ▶` — small `ChevronLeftIcon` / `ChevronRightIcon` buttons,
   disabled at the edges. The "X / Y" counter has `min-w-[3rem]` to keep
   the layout stable.
4. **Clear-history** button (`TrashIcon`) — only when `history.length > 0`.
5. **Expand-to-full** button (`ArrowsPointingOutIcon`).
6. **Collapse** button (`ChevronRightIcon`) — sets mode to `collapsed`.

Body shows the current run's:
- Tested article identity (title + PMID)
- Score / output values, side-by-side with original (filter only) or alone
  (other forms)
- LLM reasoning
- Rendered system prompt and rendered user prompt — both in collapsible
  `<details>` so users can verify slug substitution worked
- "Test on entire report" CTA when applicable (filter only today)

A successful test auto-opens the pane to `side` if it was collapsed:

```ts
if (resultsPaneMode === 'collapsed') setResultsPaneMode('side');
```

### `full`

Fullscreen modal:

```tsx
<div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl
                    w-full max-w-7xl max-h-[90vh] flex flex-col">
        ...
    </div>
</div>
```

Header is the same as side mode except:
- Sizes bump up (`h-5 w-5` icons, `min-w-[4rem]` for the counter, `p-1.5`
  / `p-2` button padding).
- Expand-to-full is replaced with **Minimize-to-side**
  (`ArrowsPointingInIcon`).
- Close button is `XMarkIcon` (sets mode to `collapsed`).

### History entry shape

Each history entry stores enough state for a faithful replay:

```ts
interface HistoryEntry {
    id: number;                 // monotonic
    timestamp: Date;
    prompts: PromptTemplate;    // snapshot of what was tested
    dataSource: { type: 'report'; reportId: number; articleIndex?: number; categoryId?: string }
              | { type: 'paste' };
    result: <form-specific response shape>;
    // filter form additionally stores the rendered prompts & original score
}
```

When viewing a non-latest entry, show a **"historical run"** indicator and
expose a **"Restore prompt"** action that copies that entry's prompts back
into the editor.

---

## 6. Maximize behavior (REQUIRED — also under-specified before)

Maximize is a single boolean (`isMaximized`) toggled by the header button
described in §1 slot 8. Behavior:

| Aspect | `false` (default) | `true` |
|--------|-------------------|--------|
| Outer wrapper | `h-full flex flex-col` | `fixed inset-0 z-50 bg-white dark:bg-gray-900 p-6 flex flex-col` |
| Body grows to | parent container | full viewport |
| Side-mode results pane width | `w-96` | `w-[700px]` |
| Slugs pane width | `w-64` | `w-64` (unchanged) |
| Modal stacking | n/a | full-mode results modal still uses `z-50` and overlays the maximized form |
| Toggle icon | `ArrowsPointingOutIcon` | `ArrowsPointingInIcon` |
| Toggle title | "Maximize" | "Exit maximize" |

Maximize **does not** unmount/remount the form, so all state
(pending edits, history, results pane mode) is preserved through toggles.

It also does **not** automatically change the results pane mode. If the
user has the pane collapsed and maximizes, it stays collapsed. (They can
expand it if desired; auto-opening would surprise users who maximized to
focus on the prompt editor.)

---

## 7. "Test on entire report" (filter only today)

A bulk-comparison flow that runs the in-editor prompt against every WIP
article for the relevant scope and shows a comparison table with deltas.
**Preview only — no DB writes.**

This is opened via a "Test on entire report" CTA from the side/full
results pane. The bulk modal has its own size:

```tsx
className="w-[calc(100vw-4rem)] max-w-[1100px] h-[calc(100vh-4rem)]"
```

Per the project's modal guidelines.

Forms that don't yet have this flow may add it later — the standard does
not require it on every form, but if it exists, it must look the way
SemanticFilterForm's does.

---

## 8. Defaults & slug fetch

Forms fetch defaults and slug catalogs at mount via `promptTestingApi`.
Two endpoints exist today:

- `getDefaults()` returns
  `{ prompts: Record<prompt_type, PromptTemplate>,
     available_slugs: Record<prompt_type, SlugInfo[]> }`
   — covers everything registered in
  `backend/services/report_summary_service.DEFAULT_PROMPTS` and
  `AVAILABLE_SLUGS`.
- `getCategorizationDefaults()` returns `{ prompt, available_slugs }` —
  covers *only* categorization, because categorization defaults live in
  `backend/services/article_categorization_service.py` rather than the
  unified registry.

This split is a known asymmetry; see audit item §A4.

---

# Audit

## Audit: `CategorizationPromptForm.tsx`

The form is structurally compliant with the standard (three columns,
maximize toggle, three-mode results pane, click-to-copy slugs, history
nav, reset confirmation, full model selector). The gaps:

### A1. ❌ Missing **Output Format** card in the slug pane

**Where**: lines 552–593 (slug pane body).

**What's there**: list of slugs only.

**What's missing**: the Output Format block that every other form has. The
categorize prompt's contract is `{"category_id": string | null}` — users
editing the prompt today have no on-screen indication of that shape. If
they write a prompt that asks the LLM for a category *name* instead of an
*id*, the run will silently fail to match a category.

**Fix**: per §2a, append:
```
OUTPUT FORMAT
    category_id:  string | null

    null is allowed when no category fits.
```

### A2. ❌ Article picker is a number input, not a dropdown

**Where**: lines 678–687.

**What's there**:
```tsx
<label>Article #</label>
<input type="number" value={selectedArticleIndex} ... />
```

**Problem**: §4 Row 2a requires an article picker that lets users
recognize the article. A bare 0-based index is unrecognizable; users have
to count rows in the report or guess. The other forms use a `<select>`
listing articles by title.

**Fix**: replace the number input with a `<select>` populated from the
selected report's articles, displaying the title (truncated to ~80 chars).
The filter form's status-bracketed style (`[PASS 0.85] Title...`) is
optional but nice.

### A3. ⚠ User-prompt label hint duplicates the slug pane

**Where**: line 614:
`(Use slugs like {title}, {categories_json})`.

The slug pane is the source of truth; the inline hint should be removed
(or shortened to "Use slugs from the panel →") so there's only one
canonical list.

### A4. ⚠ Backend defaults live outside the unified registry

**Where**:
- Other prompt types: `backend/services/report_summary_service.py`
  `DEFAULT_PROMPTS` + `AVAILABLE_SLUGS` dicts.
- Categorization: `backend/services/article_categorization_service.py`
  with its own dicts and its own router endpoint.

**Why it matters**: anyone adding a new prompt type today has to choose
which registry to extend. Two registries also means two front-end API
endpoints — the form has to know which to call.

**Fix (optional, larger refactor)**: register `categorization` in the
unified registry. Drop `getCategorizationDefaults`. Until that happens,
treat as a documented exception, not a bug.

### A5. ✅ Things the form gets right

- Header: title, status badges, Discard, Reset to Default, Save, Maximize
  (full parity).
- Maximize: same wrapper-class swap as synthesize (parity).
- Three-mode results pane (lines 797–1033): full parity.
- History with prev/next, clear, restore-prompt: parity.
- Reset-to-default with confirmation dialog: parity.
- Test panel rows 1, 2b, 3, 4: parity with synthesize.
- **Model selector**: full parity — `Use stream model` checkbox with
  `(model_id)` readout, custom-model select, reasoning-effort/temperature
  exclusion, max-tokens input.
- Click-to-copy slugs with check-mark feedback: parity.

---

## Audit: `SemanticFilterForm.tsx`

For completeness — the filter form was the trigger for the recent
restructure, and it has its own gaps from this standard:

### F1. ❌ No model selector, no current-model readout

**Where**: lines 245-251 and 311-317 hard-code
`stream?.llm_config?.semantic_filter` into the request.

**Problem**: §4 Row 3 requires the model row on every form. The user has
no on-screen indication of which model the filter test will run against,
and no way to test with a different model before saving.

**Fix**: add the model row from §4 Row 3, identical to the synthesize and
categorize forms.

### F2. ⚠ No "From JSON" mode

Acceptable per §4 Row 1 ("optional, omit when not useful"). Filter
testing is naturally tied to real WIP articles, so there's no strong case
for paste mode here. Documenting only as an intentional omission.

### F3. ⚠ No header status badges or own Save button

Acceptable per §1's "Filter exception" — saves go through the parent
stream editor. The form does expose slot 8 (Maximize), which is the
required minimum.

### F4. ✅ What the filter form gets right

- Slug pane with Output Format card (the Output Format card was
  introduced here first).
- Three-mode results pane: full parity (this was the recent restructure).
- Single-article test with WIP-list dropdown that includes status + score
  in each option.
- "Test on entire report" bulk modal — only form with this today.
- Per-query history (state keyed by `query_id`).

---

## Audit: `ContentEnrichmentForm.tsx` (reference)

Listed for completeness — this form is closest to the standard and was
mostly used to derive it.

### E1. ⚠ "Test Prompt" header could be a divider not an `<h4>`

Minor: §4 doesn't mandate the header style. Both forms work. No action.

### E2. ✅ Otherwise full parity

Header, slugs+Output Format pane, prompt editors, four-row test panel
with all of report/category/article + model selector + Run Test, three-
mode results pane, maximize, history.

---

## Recommended changes (priority order)

1. **Categorize A1** — add Output Format card. ~10 min.
2. **Categorize A2** — replace Article # number input with article-by-title
   `<select>`. ~20 min.
3. **Filter F1** — add model selector to filter test panel (copy synthesize
   Row 3). ~30 min.
4. **Categorize A3** — remove the duplicated slug-list hint from the user-
   prompt label. ~1 min.
5. **A4** (registry unification) — defer to next prompt-type addition.
