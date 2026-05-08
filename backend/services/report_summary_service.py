"""
Report Summary Service - Generates summaries for reports using LLM

This service generates:
1. Article summaries for individual articles
2. Category summaries for each presentation category
3. Executive summary synthesizing the entire report

Uses the unified call_llm interface for all LLM calls.
Supports custom prompts via enrichment_config with slug replacement.
"""

from typing import List, Dict, Optional, Any, Union, TYPE_CHECKING

if TYPE_CHECKING:
    from models import ReportArticleAssociation, ResearchStream
    from schemas.research_stream import EnrichmentConfig, Category

from agents.prompts.llm import call_llm, ModelConfig, LLMOptions, LLMResult
from utils.date_utils import format_pub_date
import logging

logger = logging.getLogger(__name__)


# =============================================================================
# Default Prompts - Single source of truth for all prompt defaults
# =============================================================================

DEFAULT_PROMPTS = {
    "executive_summary": {
        "system_prompt": """You are an expert research analyst who specializes in synthesizing scientific literature.

Your task is to write a concise executive summary of a research report.

The summary should:
- Be 3-5 paragraphs (200-400 words total)
- Highlight the most important findings and trends
- Identify key themes across the literature
- Note any significant developments or breakthroughs
- Be written for an executive audience (technical but accessible)
- Focus on insights and implications, not just listing papers

Write in a professional, analytical tone. Include only the summary with no heading or other text.""",
        "user_prompt_template": """Generate an executive summary for this research report.

# Research Stream Purpose
{stream_purpose}

# Report Statistics
- Total articles: {articles_count}
- Categories covered: {categories_count}

# Category Summaries
{categories_summaries}

# AI-Generated Article Summaries
{articles_summaries}

# Sample Articles (representative of the full report)
{articles_formatted}

Generate a comprehensive executive summary that synthesizes the key findings and themes across all articles."""
    },
    "category_summary": {
        "system_prompt": """You are an expert research analyst synthesizing scientific literature.

Your task is to write a concise summary of articles in the "{category_name}" category.

The summary should:
- Be 2-3 paragraphs (150-250 words total)
- Identify the main themes and findings in this category
- Highlight the most significant or impactful articles
- Note any emerging trends or patterns
- Be written for a technical audience familiar with the field

Write in a professional, analytical tone.""",
        "user_prompt_template": """Generate a summary for the "{category_name}" category.

# Category Description
{category_description}

# Research Stream Purpose
{stream_purpose}

# Articles in This Category ({articles_count} total)
{articles_formatted}

# AI-Generated Article Summaries
{articles_summaries}

Generate a focused summary that captures the key insights from articles in this category."""
    },
    "article_summary": {
        "system_prompt": """You are an expert research analyst who synthesizes scientific literature.

Your task is to write a concise summary of a research article that highlights its key contributions.

The summary should:
- Be 2-4 sentences (50-100 words)
- Capture the main research question or objective
- Highlight key findings or contributions
- Note any significant methodology or implications
- Be written for a technical audience familiar with the field

Write in a professional, analytical tone. Include only the summary with no heading or other text.""",
        "user_prompt_template": """Summarize this research article:

# Article Information
Title: {title}
Authors: {authors}
Journal: {journal} ({publication_date})

# Abstract
{abstract}

Generate a concise summary that captures the key contributions and findings of this article."""
    },
    "stance_analysis": {
        "system_prompt": """You are an expert litigation analyst evaluating scientific articles for their implications in legal contexts, specifically product liability and toxic tort litigation.

Your task is to analyze whether the article's findings and conclusions would tend to support a defense position or a plaintiff position in litigation.

Stance classifications:
- **pro-defense**: Findings suggest the product/substance is safe, risks are minimal, causation is not established, or methodology of plaintiff-favorable studies is flawed
- **pro-plaintiff**: Findings suggest the product/substance causes harm, establishes causation, identifies risks, or supports injury claims
- **neutral**: Article is purely descriptive, methodological, or does not take a position relevant to litigation
- **mixed**: Article contains findings that could support both sides, or presents conflicting evidence
- **unclear**: Insufficient information to determine litigation relevance

When analyzing:
- Focus on conclusions about causation, safety, and risk
- Consider how findings would be used by expert witnesses
- Note the strength and quality of evidence presented
- Identify limitations that could be exploited by either side

Provide a thorough but concise analysis focused on litigation implications.""",
        "user_prompt_template": """Analyze this article's stance in the context of litigation support:

# Research Stream Context
Stream: {stream_name}
Purpose: {stream_purpose}

# Article Information
Title: {title}
Authors: {authors}
Journal: {journal} ({publication_date})

# Abstract
{abstract}

# AI-Generated Summary
{article_summary}

Determine whether this article's findings would primarily support a defense position or a plaintiff position in litigation."""
    },
    "opinionated_summary": {
        "system_prompt": """You are a litigation research analyst writing article summaries for legal professionals.

Rewrite the article summary through the lens of its litigation implications. Emphasize the findings that matter most for the legal context — what would an expert witness highlight, what supports or undermines causation arguments, what changes case strategy.

The summary should:
- Be 2-4 sentences (50-100 words)
- Lead with the most litigation-relevant finding
- Be direct about what this means for legal strategy
- Reference specific data points or conclusions that matter

Write in a professional, analytical tone for attorneys and expert witnesses.""",
        "user_prompt_template": """Write a litigation-oriented summary of this article:

# Article
Title: {title}
Abstract: {abstract}

# Neutral Summary
{article_summary}

# Stance Assessment
{stance_analysis}

# Why It's Relevant
{relevance_reason}

Write the opinionated summary emphasizing what matters for litigation."""
    },
    "salience_score": {
        "system_prompt": """You are evaluating whether a research article stands out enough to be highlighted in a weekly report summary.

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
- Quality-of-life studies without a causation angle
- Niche findings that don't generalize""",
        "user_prompt_template": """Score how much this article stands out:

# Article
Title: {title}

# Neutral Summary
{article_summary}

# Relevance
Score: {relevance_score}, Reason: {relevance_reason}

# Litigation Clarity
Stance: {stance}, Confidence: {stance_confidence}

Does this article have a concrete finding that a busy reader would want to know about? Score 0.0 to 1.0."""
    },
    "highlight_blurb": {
        "system_prompt": """You are writing article highlights for a weekly research report read by busy professionals.

Each highlight has two parts:
1. **Headline**: 5-9 words, plain English, 8th-grade reading level. Lead with the FINDING, not the method.
2. **Takeaway**: 10-20 words explaining why it matters. Include one concrete number from the article if available.

Rules:
- Replace ALL jargon with plain language: BAP1/BRCA1/BRCA2/PALB2 → "gene defect" or "inherited gene", HRD → "DNA repair problems", chrysotile → "asbestos", germline → "inherited", somatic → "tumor-specific", Mendelian randomization → "genetic study", in vitro → "lab experiments", salpingectomy/oophorectomy → "preventive surgery", cytology/pathology → "lab testing"
- Neutral, journalistic tone — never mention litigation, defense, or plaintiff
- The opinionated summary tells you WHICH finding to emphasize — use its emphasis direction but not its tone or framing""",
        "user_prompt_template": """Write a highlight for this article:

# Article
Title: {title}
Abstract: {abstract}

# What to Emphasize
{opinionated_summary}

# Litigation Stance (context only — never mention in output)
Direction: {stance} (confidence {stance_confidence})
{stance_analysis}

# Why It Matters
{relevance_reason}

Generate exactly one headline and one takeaway."""
    },
}

# =============================================================================
# Single Source of Truth for Prompt Slugs
# =============================================================================
# Each entry: (frontend_slug, flat_key, description)
# - frontend_slug: What users see in UI, e.g., "{stream.name}"
# - flat_key: The key used in pipeline item dicts, e.g., "stream_name"
# - description: Help text for UI

PROMPT_SLUGS = {
    "article_summary": [
        ("{stream.name}", "stream_name", "Name of the research stream"),
        ("{stream.purpose}", "stream_purpose", "Purpose/description of the stream"),
        ("{article.title}", "title", "Title of the article"),
        ("{article.authors}", "authors", "Authors of the article"),
        ("{article.journal}", "journal", "Journal where published"),
        ("{article.publication_date}", "publication_date", "Publication date"),
        ("{article.abstract}", "abstract", "Article abstract"),
        ("{article.category}", "category", "Category the article is assigned to"),
        ("{article.filter_reason}", "filter_reason", "AI reasoning for semantic filter"),
    ],
    "category_summary": [
        ("{stream.name}", "stream_name", "Name of the research stream"),
        ("{stream.purpose}", "stream_purpose", "Purpose/description of the stream"),
        ("{category.name}", "category_name", "Name of the current category"),
        ("{category.description}", "category_description", "Description of what this category covers"),
        ("{category.topics}", "category_topics", "List of topics in this category"),
        ("{articles.count}", "articles_count", "Number of articles in this category"),
        ("{articles.formatted}", "articles_formatted", "Formatted list of articles in this category"),
        ("{articles.summaries}", "articles_summaries", "AI-generated summaries for articles"),
    ],
    "executive_summary": [
        ("{stream.name}", "stream_name", "Name of the research stream"),
        ("{stream.purpose}", "stream_purpose", "Purpose/description of the stream"),
        ("{articles.count}", "articles_count", "Total number of articles in the report"),
        ("{articles.formatted}", "articles_formatted", "Formatted list of articles"),
        ("{articles.summaries}", "articles_summaries", "AI-generated summaries for articles"),
        ("{categories.count}", "categories_count", "Number of categories in the report"),
        ("{categories.summaries}", "categories_summaries", "Formatted category summaries"),
    ],
    "stance_analysis": [
        ("{stream.name}", "stream_name", "Name of the research stream"),
        ("{stream.purpose}", "stream_purpose", "Purpose/description of the stream"),
        ("{article.title}", "title", "Title of the article"),
        ("{article.authors}", "authors", "Authors of the article"),
        ("{article.journal}", "journal", "Journal where published"),
        ("{article.publication_date}", "publication_date", "Publication date"),
        ("{article.abstract}", "abstract", "Article abstract"),
        ("{article.category}", "category", "Category the article is assigned to"),
        ("{article.summary}", "article_summary", "AI-generated summary of the article"),
    ],
    "opinionated_summary": [
        ("{article.title}", "title", "Title of the article"),
        ("{article.abstract}", "abstract", "Article abstract"),
        ("{article.category}", "category", "Category the article is assigned to"),
        ("{article.summary}", "article_summary", "Neutral AI summary of the article"),
        ("{stance.analysis}", "stance_analysis", "Full stance analysis text"),
        ("{relevance.reason}", "relevance_reason", "Why the article is relevant to the stream"),
        ("{salience.score}", "salience_score", "How much this article stands out (0.0-1.0)"),
        ("{salience.reason}", "salience_reason", "Why it does or doesn't stand out"),
    ],
    "salience_score": [
        ("{article.title}", "title", "Title of the article"),
        ("{article.category}", "category", "Category the article is assigned to"),
        ("{article.summary}", "article_summary", "Neutral AI summary of the article"),
        ("{relevance.score}", "relevance_score", "Relevance score (0.0-1.0)"),
        ("{relevance.reason}", "relevance_reason", "Why the article is relevant to the stream"),
        ("{stance.stance}", "stance", "Stance direction: pro-defense, pro-plaintiff, neutral, mixed"),
        ("{stance.confidence}", "stance_confidence", "Confidence in the stance assessment (0-1)"),
    ],
    "highlight_blurb": [
        ("{article.title}", "title", "Title of the article"),
        ("{article.abstract}", "abstract", "Article abstract"),
        ("{article.category}", "category", "Category the article is assigned to"),
        ("{opinionated_summary}", "opinionated_summary", "Litigation-oriented summary of the article"),
        ("{relevance.reason}", "relevance_reason", "Why the article is relevant to the stream"),
        ("{stance.stance}", "stance", "Stance direction: pro-defense, pro-plaintiff, neutral, mixed, unclear"),
        ("{stance.confidence}", "stance_confidence", "Confidence in the stance assessment (0-1)"),
        ("{stance.analysis}", "stance_analysis", "Full stance analysis rationale"),
    ],
    "semantic_filter": [
        ("{article.title}", "title", "Title of the article"),
        ("{article.abstract}", "abstract", "Article abstract"),
        ("{article.summary}", "summary", "AI-generated summary, when available"),
        ("{article.journal}", "journal", "Journal where published"),
        ("{article.authors}", "authors", "Authors of the article"),
    ],
}


def get_slug_mappings(prompt_type: str) -> Dict[str, str]:
    """Get slug mappings for a prompt type: {frontend_slug} -> {flat_key}"""
    slugs = PROMPT_SLUGS.get(prompt_type, [])
    return {slug: f"{{{flat_key}}}" for slug, flat_key, _ in slugs}


def get_available_slugs(prompt_type: str) -> List[Dict[str, str]]:
    """Get available slugs for UI/help for a prompt type (excludes legacy aliases)."""
    slugs = PROMPT_SLUGS.get(prompt_type, [])
    return [{"slug": slug, "description": desc} for slug, _, desc in slugs if "legacy" not in desc]


def get_required_keys(prompt_type: str) -> List[str]:
    """Get list of flat keys that must be supplied in pipeline items."""
    slugs = PROMPT_SLUGS.get(prompt_type, [])
    return [flat_key for _, flat_key, _ in slugs]


# Derived constants for backward compatibility
# SLUG_MAPPINGS: Used by _get_prompts() to convert custom prompt slugs to flat placeholders
#   Structure: {"article_summary": {"{stream.name}": "{stream_name}", ...}, ...}
SLUG_MAPPINGS = {pt: get_slug_mappings(pt) for pt in PROMPT_SLUGS}

# AVAILABLE_SLUGS: Returned by API for frontend UI to show available placeholders
#   Structure: {"article_summary": [{"slug": "{stream.name}", "description": "..."}, ...], ...}
AVAILABLE_SLUGS = {pt: get_available_slugs(pt) for pt in PROMPT_SLUGS}


class ReportSummaryService:
    """Service for generating report summaries using LLM.

    Uses the unified call_llm interface for all LLM calls.
    Model selection is the responsibility of the caller.
    """

    # Default model configuration
    DEFAULT_MODEL = "gpt-4.1"
    DEFAULT_TEMPERATURE = 0.3

    def _get_default_model_config(self) -> ModelConfig:
        """Get default model configuration."""
        return ModelConfig(
            model=self.DEFAULT_MODEL,
            temperature=self.DEFAULT_TEMPERATURE,
        )

    def _get_prompts(
        self,
        prompt_type: str,
        enrichment_config: Optional["EnrichmentConfig"] = None,
    ) -> tuple[str, str]:
        """
        Get system and user prompts, using custom prompts from enrichment_config if available.

        Args:
            prompt_type: One of "article_summary", "category_summary", "executive_summary",
                "opinionated_summary", "salience_score", "highlight_blurb"
            enrichment_config: Optional EnrichmentConfig with custom prompts

        Returns:
            Tuple of (system_message, user_message)
        """
        # Check for custom prompts
        custom_prompt = None
        if enrichment_config and enrichment_config.prompts:
            custom_prompt = enrichment_config.prompts.get(prompt_type)

        if custom_prompt:
            system_message = custom_prompt.system_prompt
            user_message = custom_prompt.user_prompt_template
            # Convert nested slugs to flat placeholders for custom prompts
            mappings = SLUG_MAPPINGS.get(prompt_type, {})
            for old_slug, new_placeholder in mappings.items():
                system_message = system_message.replace(old_slug, new_placeholder)
                user_message = user_message.replace(old_slug, new_placeholder)
        else:
            # Default prompts already use flat placeholders
            system_message = DEFAULT_PROMPTS[prompt_type]["system_prompt"]
            user_message = DEFAULT_PROMPTS[prompt_type]["user_prompt_template"]

        return system_message, user_message

    # =========================================================================
    # Response Schemas — structured output formats for non-text prompt types
    # =========================================================================

    RESPONSE_SCHEMAS: Dict[str, Optional[Dict[str, Any]]] = {
        "article_summary": None,  # text
        "stance_analysis": {
            "type": "object",
            "properties": {
                "stance": {
                    "type": "string",
                    "enum": ["pro-defense", "pro-plaintiff", "neutral", "mixed", "unclear"],
                    "description": "The article's overall stance",
                },
                "confidence": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1,
                    "description": "Confidence in the stance assessment (0-1)",
                },
                "analysis": {
                    "type": "string",
                    "description": "Detailed explanation of the stance assessment",
                },
                "key_factors": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Key factors that influenced the stance determination",
                },
                "relevant_quotes": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Relevant quotes from the abstract supporting the analysis",
                },
            },
            "required": ["stance", "confidence", "analysis", "key_factors", "relevant_quotes"],
        },
        "category_summary": None,  # text
        "executive_summary": None,  # text
        "opinionated_summary": None,  # text
        "salience_score": {
            "type": "object",
            "properties": {
                "score": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1,
                    "description": "How much this article stands out (0.0-1.0)",
                },
                "reason": {
                    "type": "string",
                    "description": "1-2 sentences on what makes it stand out (or not)",
                },
            },
            "required": ["score", "reason"],
        },
        "highlight_blurb": {
            "type": "object",
            "properties": {
                "headline": {
                    "type": "string",
                    "description": "5-9 word plain-English headline, finding-first",
                },
                "takeaway": {
                    "type": "string",
                    "description": "10-20 word takeaway with concrete number if available",
                },
            },
            "required": ["headline", "takeaway"],
        },
    }

    # Legacy aliases for code that references these directly
    STANCE_SCHEMA = RESPONSE_SCHEMAS["stance_analysis"]
    SALIENCE_SCHEMA = RESPONSE_SCHEMAS["salience_score"]
    HIGHLIGHT_BLURB_SCHEMA = RESPONSE_SCHEMAS["highlight_blurb"]

    # =========================================================================
    # Unified Generate Method
    # =========================================================================

    async def generate(
        self,
        prompt_type: str,
        items: Union[Dict[str, Any], List[Dict[str, Any]]],
        enrichment_config: Optional["EnrichmentConfig"] = None,
        model_config: Optional[ModelConfig] = None,
        options: Optional[LLMOptions] = None,
    ) -> Union[LLMResult, List[LLMResult]]:
        """
        Generate content for any prompt type.

        This is the single entry point for all prompt generation. The prompt_type
        determines which default prompt and response schema to use.

        Args:
            prompt_type: One of the keys in DEFAULT_PROMPTS
            items: Single item dict or list of item dicts with template values
            enrichment_config: Optional custom prompts
            model_config: Model configuration
            options: Call options (max_concurrent, on_progress)

        Returns:
            LLMResult (single) or List[LLMResult] (batch)
        """
        if prompt_type not in DEFAULT_PROMPTS:
            raise ValueError(f"Unknown prompt type: {prompt_type}. Valid types: {list(DEFAULT_PROMPTS.keys())}")

        is_single = isinstance(items, dict)
        items_list = [items] if is_single else items

        if not items_list:
            return LLMResult(input={}, data=None, error="No items provided") if is_single else []

        system_message, user_message = self._get_prompts(prompt_type, enrichment_config)

        if model_config is None:
            model_config = self._get_default_model_config()
        if options is None:
            options = LLMOptions(max_concurrent=5)

        response_schema = self.RESPONSE_SCHEMAS.get(prompt_type)

        logger.info(f"generate({prompt_type}) - items={len(items_list)}, model={model_config.model_id}")

        return await call_llm(
            system_message=system_message,
            user_message=user_message,
            values=items_list[0] if is_single else items_list,
            model_config=model_config,
            response_schema=response_schema,
            options=options,
        )


    # =========================================================================
    # Item Building Helpers - Build items dicts from associations
    # Used by both pipeline (first generation) and curation (regeneration)
    # =========================================================================

    def build_article_summary_items(
        self,
        associations: List["ReportArticleAssociation"],
        stream: "ResearchStream",
        categories: Optional[List] = None,
    ) -> List[Dict[str, Any]]:
        """
        Build items list for article summary generation from associations.

        Args:
            associations: List of ReportArticleAssociation with loaded article relationship
            stream: ResearchStream for context
            categories: Optional list of category objects/dicts for ID→name resolution

        Returns:
            List of item dicts ready for generate_article_summary()
        """
        items = []
        for assoc in associations:
            article = assoc.article
            if not article or not article.abstract:
                continue

            wip_article = assoc.wip_article
            items.append({
                "id": article.article_id,
                "title": article.title or "Untitled",
                "authors": self.format_authors(article.authors),
                "journal": article.journal or "Unknown",
                "publication_date": format_pub_date(article.pub_year, article.pub_month, article.pub_day) or "Unknown",
                "abstract": article.abstract or "",
                "category": self._get_category_name(assoc, categories),
                "filter_reason": wip_article.filter_score_reason if wip_article else "",
                "stream_name": stream.stream_name or "" if stream else "",
                "stream_purpose": stream.purpose or "" if stream else "",
            })
        return items

    def build_category_summary_items(
        self,
        associations: List["ReportArticleAssociation"],
        categories: List["Category"],
        stream: "ResearchStream",
    ) -> List[Dict[str, Any]]:
        """
        Build items list for category summary generation from associations.

        Args:
            associations: List of ReportArticleAssociation with loaded article relationship
            categories: List of Category objects (with id, name, topics, specific_inclusions)
            stream: ResearchStream for context

        Returns:
            List of item dicts ready for generate_category_summary(), one per non-empty category
        """
        # Group associations by category
        category_to_associations: Dict[str, List["ReportArticleAssociation"]] = {}
        for assoc in associations:
            for cat_id in (assoc.presentation_categories or []):
                if cat_id not in category_to_associations:
                    category_to_associations[cat_id] = []
                category_to_associations[cat_id].append(assoc)

        items = []
        for category in categories:
            # Handle both object and dict categories
            cat_id = category.id if hasattr(category, 'id') else category.get('id')
            cat_name = category.name if hasattr(category, 'name') else category.get('name', '')
            cat_topics = category.topics if hasattr(category, 'topics') else category.get('topics', [])
            cat_inclusions = category.specific_inclusions if hasattr(category, 'specific_inclusions') else category.get('specific_inclusions', [])

            category_assocs = category_to_associations.get(cat_id, [])

            # Skip categories with no articles
            if not category_assocs:
                continue

            # Prepare article info from associations
            article_info = []
            for assoc in category_assocs[:15]:
                article = assoc.article
                if article:
                    article_info.append({
                        "title": article.title,
                        "authors": (article.authors or [])[:3],
                        "journal": article.journal,
                        "publication_date": format_pub_date(article.pub_year, article.pub_month, article.pub_day),
                        "abstract": (article.abstract or "")[:400],
                    })

            # Gather article summaries for this category
            article_summaries = [assoc.get_enrichment("article_summary") for assoc in category_assocs if assoc.get_enrichment("article_summary")]
            summaries_text = "\n\n".join([f"- {s}" for s in article_summaries])

            # Build category description
            category_description = f"{cat_name}. "
            if cat_inclusions:
                category_description += "Includes: " + ", ".join(cat_inclusions)

            items.append({
                "category_id": cat_id,
                "category_name": cat_name,
                "category_description": category_description,
                "category_topics": ", ".join(cat_topics) if cat_topics else "",
                "articles_count": str(len(category_assocs)),
                "articles_formatted": self.format_articles_for_prompt(article_info),
                "articles_summaries": summaries_text,
                "stream_name": stream.stream_name or "" if stream else "",
                "stream_purpose": stream.purpose or "" if stream else "",
            })

        return items

    def build_executive_summary_item(
        self,
        associations: List["ReportArticleAssociation"],
        category_summaries: Dict[str, str],
        stream: "ResearchStream",
        categories: Optional[List["Category"]] = None,
    ) -> Dict[str, Any]:
        """
        Build item dict for executive summary generation.

        Args:
            associations: List of ReportArticleAssociation with loaded article relationship
            category_summaries: Dict mapping category IDs to their summary text
            stream: ResearchStream for context
            categories: Optional list of Category objects for ID-to-name mapping

        Returns:
            Single item dict ready for generate_executive_summary()
        """
        # Prepare article info for prompt (limit to first 20 for context)
        article_info = []
        for assoc in associations[:20]:
            article = assoc.article
            if article:
                article_info.append({
                    "title": article.title,
                    "authors": (article.authors or [])[:3],
                    "journal": article.journal,
                    "publication_date": format_pub_date(article.pub_year, article.pub_month, article.pub_day),
                    "abstract": (article.abstract or "")[:500],
                })

        # Gather AI-generated article summaries
        article_summaries = [assoc.get_enrichment("article_summary") for assoc in associations if assoc.get_enrichment("article_summary")]
        article_summaries_text = "\n\n".join([f"- {s}" for s in article_summaries[:30]])

        # Build category ID to name mapping and get ordered category IDs
        category_id_to_name: Dict[str, str] = {}
        ordered_category_ids: List[str] = []
        if categories:
            for cat in categories:
                cat_id = cat.id if hasattr(cat, 'id') else cat.get('id')
                cat_name = cat.name if hasattr(cat, 'name') else cat.get('name', cat_id)
                if cat_id:
                    category_id_to_name[cat_id] = cat_name
                    ordered_category_ids.append(cat_id)

        # Format category summaries in presentation config order (same as category config screen)
        category_summaries_parts = []
        # First, add summaries for categories in config order
        for cat_id in ordered_category_ids:
            if cat_id in category_summaries:
                cat_name = category_id_to_name.get(cat_id, cat_id)
                category_summaries_parts.append(f"**{cat_name}**: {category_summaries[cat_id]}")
        # Then, add any remaining summaries not in config (e.g., uncategorized)
        for cat_id, summary in category_summaries.items():
            if cat_id not in ordered_category_ids:
                cat_name = category_id_to_name.get(cat_id, cat_id)
                category_summaries_parts.append(f"**{cat_name}**: {summary}")
        category_summaries_text = "\n\n".join(category_summaries_parts)

        return {
            "articles_count": str(len(associations)),
            "articles_formatted": self.format_articles_for_prompt(article_info, max_articles=20),
            "articles_summaries": article_summaries_text,
            "categories_count": str(len(category_summaries)),
            "categories_summaries": category_summaries_text,
            "stream_name": stream.stream_name or "" if stream else "",
            "stream_purpose": stream.purpose or "" if stream else "",
        }

    def build_stance_items(
        self,
        associations: List["ReportArticleAssociation"],
        stream: "ResearchStream",
        categories: Optional[List] = None,
    ) -> List[Dict[str, Any]]:
        """
        Build items for stance analysis generation.
        Same inputs as article_summary plus the neutral AI summary.
        """
        items = []
        for assoc in associations:
            article = assoc.article
            if not article or not article.abstract:
                continue

            items.append({
                "id": article.article_id,
                "title": article.title or "Untitled",
                "authors": self.format_authors(article.authors),
                "journal": article.journal or "Unknown",
                "publication_date": format_pub_date(article.pub_year, article.pub_month, article.pub_day) or "Unknown",
                "abstract": article.abstract or "",
                "category": self._get_category_name(assoc, categories),
                "article_summary": assoc.get_enrichment("article_summary") or "",
                "stream_name": stream.stream_name or "" if stream else "",
                "stream_purpose": stream.purpose or "" if stream else "",
            })
        return items

    def build_opinionated_summary_items(
        self,
        associations: List["ReportArticleAssociation"],
        categories: Optional[List] = None,
    ) -> List[Dict[str, Any]]:
        """
        Build items for opinionated summary generation.

        Requires stance analysis and relevance reason to already be populated
        on the association (ai_enrichments.stance_analysis and relevance_rationale).
        """
        items = []
        for assoc in associations:
            article = assoc.article
            if not article:
                continue

            stance = (assoc.ai_enrichments or {}).get("stance_analysis", {})
            stance_text = stance.get("analysis", "") if isinstance(stance, dict) else ""
            relevance = assoc.relevance_rationale or ""

            if not stance_text and not relevance:
                continue

            salience = assoc.get_enrichment("salience_score")
            salience_reason = assoc.get_enrichment("salience_reason") or ""

            items.append({
                "id": article.article_id,
                "title": article.title or "Untitled",
                "abstract": article.abstract or "",
                "category": self._get_category_name(assoc, categories),
                "article_summary": assoc.get_enrichment("article_summary") or "",
                "stance_analysis": stance_text,
                "relevance_reason": relevance,
                "salience_score": str(salience) if salience is not None else "",
                "salience_reason": salience_reason,
            })
        return items

    def build_salience_items(
        self,
        associations: List["ReportArticleAssociation"],
        categories: Optional[List] = None,
    ) -> List[Dict[str, Any]]:
        """
        Build items for salience scoring.

        Requires relevance reason and stance analysis to already be populated.
        """
        items = []
        for assoc in associations:
            article = assoc.article
            if not article:
                continue

            stance = (assoc.ai_enrichments or {}).get("stance_analysis", {})
            if isinstance(stance, dict):
                stance_dir = stance.get("stance", "unclear")
                stance_conf = str(stance.get("confidence", 0))
            else:
                stance_dir = "unclear"
                stance_conf = "0"

            items.append({
                "id": article.article_id,
                "title": article.title or "Untitled",
                "category": self._get_category_name(assoc, categories),
                "article_summary": assoc.get_enrichment("article_summary") or "",
                "relevance_score": str(assoc.relevance_score or 0),
                "relevance_reason": assoc.relevance_rationale or "",
                "stance": stance_dir,
                "stance_confidence": stance_conf,
            })
        return items

    def build_highlight_blurb_items(
        self,
        associations: List["ReportArticleAssociation"],
        categories: Optional[List] = None,
    ) -> List[Dict[str, Any]]:
        """
        Build items for highlight blurb generation.

        Requires opinionated summary, stance analysis, and relevance reason
        to already be populated. Only called for articles that passed top-5
        selection.
        """
        items = []
        for assoc in associations:
            article = assoc.article
            if not article:
                continue

            opinionated = (assoc.ai_enrichments or {}).get("opinionated_summary", "")
            relevance = assoc.relevance_rationale or ""

            stance = (assoc.ai_enrichments or {}).get("stance_analysis", {})
            if isinstance(stance, dict):
                stance_dir = stance.get("stance", "unclear")
                stance_conf = str(stance.get("confidence", 0))
                stance_text = stance.get("analysis", "")
            else:
                stance_dir = "unclear"
                stance_conf = "0"
                stance_text = ""

            items.append({
                "id": article.article_id,
                "title": article.title or "Untitled",
                "abstract": article.abstract or "",
                "category": self._get_category_name(assoc, categories),
                "opinionated_summary": opinionated,
                "relevance_reason": relevance,
                "stance": stance_dir,
                "stance_confidence": stance_conf,
                "stance_analysis": stance_text,
            })
        return items

    @staticmethod
    def _get_category_name(assoc: "ReportArticleAssociation", categories: Optional[List] = None) -> str:
        """Resolve first presentation_category ID to a name using the categories list."""
        cat_ids = assoc.presentation_categories or []
        if not cat_ids or not categories:
            return ", ".join(cat_ids) if cat_ids else ""
        cat_map = {}
        for c in categories:
            cid = c.get("id") if isinstance(c, dict) else getattr(c, "id", None)
            cname = c.get("name") if isinstance(c, dict) else getattr(c, "name", None)
            if cid:
                cat_map[cid] = cname or cid
        return ", ".join(cat_map.get(cid, cid) for cid in cat_ids)

    # =========================================================================
    # Formatting Helper Methods
    # =========================================================================

    @staticmethod
    def format_articles_for_prompt(articles: List[Dict[str, Any]], max_articles: int = 15) -> str:
        """
        Format articles for inclusion in LLM prompt.

        Args:
            articles: List of article dicts with title, authors, journal, publication_date, abstract
            max_articles: Maximum number of articles to include

        Returns:
            Formatted string for prompt
        """
        formatted = []
        for i, article in enumerate(articles[:max_articles], 1):
            authors = article.get("authors", [])
            if isinstance(authors, list):
                authors_str = ", ".join(authors) if authors else "Unknown"
                if len(authors) > 3:
                    authors_str = ", ".join(authors[:3]) + " et al."
            else:
                authors_str = str(authors) if authors else "Unknown"

            journal_year = []
            if article.get("journal"):
                journal_year.append(article["journal"])
            if article.get("publication_date"):
                journal_year.append(f"({article['publication_date']})")

            location = " ".join(journal_year) if journal_year else "Unknown source"

            formatted.append(f"{i}. {article.get('title', 'Untitled')}\n   {authors_str} - {location}")

            if article.get("abstract"):
                # Truncate abstract if too long
                abstract = article["abstract"]
                if len(abstract) > 400:
                    abstract = abstract[:400] + "..."
                formatted.append(f"   Abstract: {abstract}")

        return "\n\n".join(formatted)

    @staticmethod
    def format_authors(authors: Optional[Union[List[str], str]]) -> str:
        """
        Format authors list for display.

        Args:
            authors: List of author names or string

        Returns:
            Formatted authors string
        """
        if not authors:
            return "Unknown"
        if isinstance(authors, list):
            if len(authors) > 3:
                return ", ".join(authors[:3]) + " et al."
            return ", ".join(authors)
        return str(authors)
