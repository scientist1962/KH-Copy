"""
Semantic Filter Service — single source of truth for the semantic filter.

This module owns:
- Prompt construction for the filter (system criteria + per-article rendering)
- {article.X} -> {X} slug translation (so user-edited templates work)
- Calling the AI evaluation service to score each item
- Normalizing per-item results into a uniform shape

It is used by:
- pipeline_service._apply_semantic_filter (production path; persists to WIP rows)
- retrieval_testing_service.filter_articles (test path; returns to API caller)

If you need to change how the filter prompt is built, change it here only.
"""

from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from agents.prompts.llm import LLMOptions, ModelConfig
from schemas.research_stream import PromptTemplate


# Frontend-visible slugs -> flat keys eval_service substitutes per item.
# Keep in sync with PROMPT_SLUGS["semantic_filter"] in report_summary_service.
_SLUG_TRANSLATIONS = {
    "{article.title}": "{title}",
    "{article.abstract}": "{abstract}",
    "{article.summary}": "{summary}",
    "{article.journal}": "{journal}",
    "{article.authors}": "{authors}",
}


# Default per-article rendering used when a filter has no user_prompt_template
# override. Production WIP records carry `summary` (the AI-generated article
# summary populated upstream); test items may not, in which case eval_service
# substitutes the empty string.
DEFAULT_USER_TEMPLATE = """## Article
Title: {article.title}
Abstract: {article.abstract}
AI Summary: {article.summary}
Journal: {article.journal}
Authors: {article.authors}"""


def build_semantic_filter_prompt(prompt: PromptTemplate) -> str:
    """Build the prompt template fed into eval_service.score for the filter.

    Combines the system_prompt (the scoring criteria) with the user template
    (per-article rendering), translates {article.X} slugs to the flat keys
    eval_service expects, and appends the score instruction.

    The returned template still contains {min_value} / {max_value} placeholders
    which eval_service fills in at call time, plus the per-item field placeholders
    ({title}, {abstract}, etc.) that eval_service substitutes per item.
    """
    user_template = prompt.user_prompt_template or DEFAULT_USER_TEMPLATE
    for slug, flat_key in _SLUG_TRANSLATIONS.items():
        user_template = user_template.replace(slug, flat_key)

    return f"""## Task
{prompt.system_prompt}

{user_template}

Score from {{min_value}} to {{max_value}}."""


@dataclass
class SemanticFilterResult:
    """Per-item filter outcome returned by apply_semantic_filter."""
    item_id: str
    passed: bool
    score: float
    reasoning: str
    error: Optional[str] = None


async def apply_semantic_filter(
    items: List[Dict[str, Any]],
    prompt: PromptTemplate,
    threshold: float,
    eval_service: Any,  # AIEvaluationService — typed loosely to avoid circular import
    llm_config: Optional[ModelConfig] = None,
    options: Optional[LLMOptions] = None,
) -> List[SemanticFilterResult]:
    """Score a batch of items against the filter prompt.

    Args:
        items: Each item is a dict containing at minimum an "id" key plus the
            field-keys referenced by the prompt template (title, abstract,
            summary, journal, authors — flat keys, not the user-facing
            {article.X} slugs).
        prompt: The PromptTemplate (system_prompt + user_prompt_template) for
            this filter. system_prompt is the scoring criteria; user_prompt_template
            controls per-article rendering and supports {article.X} slugs.
            Pass an empty user_prompt_template to use the default scaffold.
        threshold: Articles scoring below this fail the filter.
        eval_service: AIEvaluationService instance.
        llm_config: Optional model overrides for this stage.
        options: Optional LLMOptions (max_concurrent, on_progress).

    Returns one SemanticFilterResult per input item, in input order.
    """
    if not items:
        return []

    prompt_template = build_semantic_filter_prompt(prompt)

    eval_results = await eval_service.score(
        items=items,
        prompt_template=prompt_template,
        min_value=0.0,
        max_value=1.0,
        include_reasoning=True,
        model_config=llm_config,
        options=options,
    )

    out: List[SemanticFilterResult] = []
    for r in eval_results:
        item_id = str(r.input.get("id", ""))
        if not r.ok:
            out.append(SemanticFilterResult(
                item_id=item_id, passed=False, score=0.0, reasoning="",
                error=r.error,
            ))
            continue
        score = r.data.get("value", 0.0) if r.data else 0.0
        reasoning = r.data.get("reasoning", "") if r.data else ""
        out.append(SemanticFilterResult(
            item_id=item_id,
            passed=score >= threshold,
            score=score,
            reasoning=reasoning,
        ))
    return out
