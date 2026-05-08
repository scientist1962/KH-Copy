import { useState, useEffect, useCallback, useMemo } from 'react';
import {
    XMarkIcon,
    ArrowTopRightOnSquareIcon,
    BeakerIcon,
    PencilSquareIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    ChevronDownIcon,
    LinkIcon,
    ScaleIcon,
    FunnelIcon,
    BookOpenIcon,
    TableCellsIcon
} from '@heroicons/react/24/outline';
import { ChatBubbleLeftRightIcon, CheckBadgeIcon } from '@heroicons/react/24/solid';
import { documentAnalysisApi } from '../../lib/api/documentAnalysisApi';
import { articleApi, FullTextContentResponse } from '../../lib/api/articleApi';
import { reportApi } from '../../lib/api/reportApi';
import { trackEvent } from '../../lib/api/trackingApi';
import { ReportArticle } from '../../types/report';
import { CanonicalResearchArticle } from '../../types/canonical_types';
import { StanceAnalysisResult } from '../../types/document_analysis';
import ChatTray from '../chat/ChatTray';
import { PayloadHandler } from '../../types/chat';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
import StanceAnalysisDisplay, { getStanceInfo } from '../ui/StanceAnalysisDisplay';
import ArticleNotes from './ArticleNotes';
import StarButton from './StarButton';
import CitationMenu from './CitationMenu';
import { formatArticleDate, getYearString } from '../../utils/dateUtils';

type WorkspaceTab = 'analysis' | 'notes' | 'links' | 'resources' | 'enrichments';

// Union type for articles from different sources
type ViewerArticle = ReportArticle | CanonicalResearchArticle;

// Helper to check if article is database-backed
function isDbBackedArticle(article: ViewerArticle): article is ReportArticle {
    return 'article_id' in article && typeof article.article_id === 'number';
}

// Helper to normalize article data for display
function normalizeArticle(article: ViewerArticle) {
    if (isDbBackedArticle(article)) {
        return {
            id: article.article_id,
            title: article.title,
            authors: article.authors,
            journal: article.journal,
            pmid: article.pmid,
            doi: article.doi,
            abstract: article.abstract,
            url: article.url,
            pub_year: article.pub_year,
            pub_month: article.pub_month,
            pub_day: article.pub_day,
            ai_summary: article.ai_summary,
            ai_enrichments: article.ai_enrichments,
            relevance_score: article.relevance_score,
            relevance_rationale: article.relevance_rationale,
        };
    }
    // CanonicalResearchArticle
    return {
        id: article.id,
        title: article.title,
        authors: article.authors,
        journal: article.journal,
        pmid: article.pmid,
        doi: article.doi,
        abstract: article.abstract,
        url: article.url,
        pub_year: article.pub_year,
        pub_month: article.pub_month,
        pub_day: article.pub_day,
        ai_summary: undefined,
        ai_enrichments: article.ai_enrichments,
        relevance_score: article.relevance_score,
        relevance_rationale: undefined,
    };
}

interface ArticleViewerModalProps {
    articles: ViewerArticle[];
    initialIndex?: number;
    onClose: () => void;
    /** Chat context to pass to the embedded chat tray */
    chatContext?: Record<string, any>;
    /** Payload handlers for chat */
    chatPayloadHandlers?: Record<string, PayloadHandler>;
    /** Callback when article data is updated (notes, enrichments) */
    onArticleUpdate?: (articleId: number, updates: { notes?: string; ai_enrichments?: any }) => void;
    /** If true, articles list is a filtered subset */
    isFiltered?: boolean;
    /** Report title to display in the header (when viewing from a report) */
    reportTitle?: string;
    /** Callback when star is toggled - receives article_id */
    onToggleStar?: (articleId: number) => void;
}

export default function ArticleViewerModal({
    articles,
    initialIndex = 0,
    onClose,
    chatContext,
    chatPayloadHandlers,
    onArticleUpdate,
    isFiltered = false,
    reportTitle,
    onToggleStar
}: ArticleViewerModalProps) {
    const [currentIndex, setCurrentIndex] = useState(initialIndex);
    const rawArticle = articles[currentIndex];
    const article = rawArticle ? normalizeArticle(rawArticle) : null;
    const isDbBacked = rawArticle ? isDbBackedArticle(rawArticle) : false;
    const articleId = isDbBacked && rawArticle ? (rawArticle as ReportArticle).article_id : undefined;

    // Chat state
    const [isChatOpen, setIsChatOpen] = useState(false);

    // Article details collapsed state
    const [detailsExpanded, setDetailsExpanded] = useState(false);

    // Workspace state
    const [activeTab, setActiveTab] = useState<WorkspaceTab>('analysis');

    // Full text content state - keyed by pmid to cache results
    const [fullTextContentCache, setFullTextContentCache] = useState<Record<string, FullTextContentResponse>>({});
    const [loadingFullText, setLoadingFullText] = useState(false);

    // Stance analysis state - keyed by article id to preserve results when navigating
    const [stanceCache, setStanceCache] = useState<Record<string, StanceAnalysisResult>>({});
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [analysisError, setAnalysisError] = useState<string | null>(null);

    // Cache key for stance results (works for both DB and non-DB articles)
    const cacheKey = article?.id?.toString();

    // Memoize chat context to include full current article info
    // Must be after stanceCache declaration since it depends on it
    // Override current_page to 'article_viewer' for article-specific chat behavior
    const articleChatContext = useMemo(() => {
        if (!chatContext) return undefined;

        // Use cached stance result if available, otherwise fall back to article's ai_enrichments
        const currentStance = cacheKey ? stanceCache[cacheKey] : null;
        const stanceAnalysis = currentStance || article?.ai_enrichments?.stance_analysis;

        return {
            ...chatContext,
            current_page: 'article_viewer',  // Override to use article_viewer page config
            current_article: article ? {
                // Pass full article data (everything except full text)
                article_id: article.id,
                pmid: article.pmid,
                doi: article.doi,
                title: article.title,
                authors: article.authors,
                journal: article.journal,
                pub_year: article.pub_year,
                pub_month: article.pub_month,
                pub_day: article.pub_day,
                url: article.url,
                abstract: article.abstract,
                ai_summary: article.ai_summary,
                ai_enrichments: article.ai_enrichments,
                relevance_score: article.relevance_score,
                relevance_rationale: article.relevance_rationale,
                // Override stance with cached result if available
                stance_analysis: stanceAnalysis ? {
                    stance: stanceAnalysis.stance,
                    confidence: stanceAnalysis.confidence,
                    analysis: stanceAnalysis.analysis,
                    key_factors: stanceAnalysis.key_factors,
                } : undefined,
            } : undefined
        };
    }, [chatContext, article, cacheKey, stanceCache]);

    const hasPrevious = currentIndex > 0;
    const hasNext = currentIndex < articles.length - 1;

    const prevArticle = hasPrevious ? normalizeArticle(articles[currentIndex - 1]) : null;
    const nextArticle = hasNext ? normalizeArticle(articles[currentIndex + 1]) : null;

    const handlePrevious = useCallback(() => {
        if (currentIndex > 0) {
            const prevArticle = normalizeArticle(articles[currentIndex - 1]);
            trackEvent('article_navigate', { direction: 'prev', pmid: prevArticle.pmid, article_id: prevArticle.id });
            setCurrentIndex(currentIndex - 1);
        }
    }, [currentIndex, articles]);

    const handleNext = useCallback(() => {
        if (currentIndex < articles.length - 1) {
            const nextArticle = normalizeArticle(articles[currentIndex + 1]);
            trackEvent('article_navigate', { direction: 'next', pmid: nextArticle.pmid, article_id: nextArticle.id });
            setCurrentIndex(currentIndex + 1);
        }
    }, [currentIndex, articles]);

    const stanceResult = cacheKey ? stanceCache[cacheKey] : null;
    const streamId = chatContext?.stream_id as number | undefined;
    const reportId = chatContext?.report_id as number | undefined;

    // Initialize caches from article data when article changes
    useEffect(() => {
        if (!article || !cacheKey) return;

        // Initialize stance from article data if not already cached
        if (stanceCache[cacheKey] === undefined && article.ai_enrichments?.stance_analysis) {
            setStanceCache(prev => ({ ...prev, [cacheKey]: article.ai_enrichments!.stance_analysis! }));
        }
    }, [cacheKey]);

    // Reset error state when switching articles (cache is preserved)
    useEffect(() => {
        setAnalysisError(null);
    }, [currentIndex]);

    // Fetch full text content from PMC
    const currentFullText = article?.pmid ? fullTextContentCache[article.pmid] : undefined;

    const fetchFullTextContent = useCallback(async () => {
        if (!article?.pmid || fullTextContentCache[article.pmid]) return;

        setLoadingFullText(true);
        try {
            const response = await articleApi.getFullTextContent(article.pmid);
            setFullTextContentCache(prev => ({
                ...prev,
                [article.pmid as string]: response
            }));
        } catch (error) {
            console.error('Failed to fetch full text content:', error);
            // Cache error response to prevent repeated failed requests
            setFullTextContentCache(prev => ({
                ...prev,
                [article.pmid as string]: {
                    pmid: article.pmid as string,
                    pmc_id: null,
                    full_text: null,
                    source: null,
                    links: null,
                    error: 'Failed to fetch full text'
                }
            }));
        } finally {
            setLoadingFullText(false);
        }
    }, [article?.pmid, fullTextContentCache]);

    // Auto-fetch full text when switching to the links or resources tab
    useEffect(() => {
        if ((activeTab === 'links' || activeTab === 'resources') && article?.pmid && !fullTextContentCache[article.pmid]) {
            fetchFullTextContent();
        }
    }, [activeTab, article?.pmid, fullTextContentCache, fetchFullTextContent]);

    // Split links into full-text vs additional resources by PubMed category
    const fullTextOnlyLinks = useMemo(() => {
        return (currentFullText?.links || []).filter(l => l.categories.includes('Full Text Sources'));
    }, [currentFullText?.links]);

    const additionalResourceLinks = useMemo(() => {
        return (currentFullText?.links || []).filter(l => !l.categories.includes('Full Text Sources'));
    }, [currentFullText?.links]);

    // Handle escape key
    useEffect(() => {
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                trackEvent('article_close', { pmid: article?.pmid, article_id: article?.id });
                onClose();
            }
        };
        window.addEventListener('keydown', handleEscape);
        return () => window.removeEventListener('keydown', handleEscape);
    }, [onClose, article]);


    const runAnalysis = async () => {
        if (!article?.abstract) {
            setAnalysisError('No abstract available for analysis');
            return;
        }

        if (!streamId) {
            setAnalysisError('No research stream context available');
            return;
        }

        trackEvent('article_ai_analysis', { pmid: article.pmid, article_id: article.id });
        setIsAnalyzing(true);
        setAnalysisError(null);

        try {
            const result = await documentAnalysisApi.analyzeStance({
                article: {
                    title: article.title,
                    abstract: article.abstract,
                    authors: article.authors,
                    journal: article.journal,
                    pub_year: article.pub_year,
                    pub_month: article.pub_month,
                    pub_day: article.pub_day,
                    pmid: article.pmid,
                    doi: article.doi
                },
                stream_id: streamId
            });

            // Update local cache
            setStanceCache(prev => ({ ...prev, [cacheKey!]: result }));
            setActiveTab('analysis');

            // Persist to backend if we have a report context AND article is DB-backed
            if (reportId && articleId && isDbBacked) {
                try {
                    const enrichments = { stance_analysis: result };
                    await reportApi.updateArticleEnrichments(reportId, articleId, enrichments);
                    // Notify parent of the update
                    onArticleUpdate?.(articleId, { ai_enrichments: enrichments });
                } catch (saveErr) {
                    console.error('Failed to save stance analysis:', saveErr);
                    // Don't fail the operation - the analysis is still visible locally
                }
            }
        } catch (err) {
            setAnalysisError(err instanceof Error ? err.message : 'Analysis failed');
        } finally {
            setIsAnalyzing(false);
        }
    };

    const formatAuthors = (authors: string[]) => {
        if (!authors || authors.length === 0) return 'Unknown authors';
        return authors.join(', ');
    };

    const truncateTitle = (title: string, maxLength: number = 80) => {
        if (title.length <= maxLength) return title;
        return title.substring(0, maxLength).trim() + '...';
    };

    const tabs = [
        { id: 'analysis' as WorkspaceTab, label: 'Litigation Implications', icon: BeakerIcon },
        { id: 'enrichments' as WorkspaceTab, label: 'Enrichments', icon: TableCellsIcon },
        { id: 'notes' as WorkspaceTab, label: 'Notes', icon: PencilSquareIcon },
        { id: 'links' as WorkspaceTab, label: 'Full Text', icon: LinkIcon },
        { id: 'resources' as WorkspaceTab, label: 'Resources', icon: BookOpenIcon }
    ];

    const handleClose = useCallback(() => {
        trackEvent('article_close', { pmid: article?.pmid, article_id: article?.id });
        onClose();
    }, [article, onClose]);

    if (!article) {
        return null;
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/50"
                onClick={handleClose}
            />

            {/* Modal */}
            <div
                className="relative w-[95vw] h-[90vh] bg-white dark:bg-gray-800 rounded-lg shadow-2xl flex flex-col overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex-shrink-0 flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
                    <div className="flex items-center gap-4">
                        {/* Navigation arrows */}
                        {articles.length > 1 && (
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={handlePrevious}
                                    disabled={!hasPrevious}
                                    className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed"
                                    title={prevArticle ? `Previous: ${prevArticle.title.substring(0, 50)}${prevArticle.title.length > 50 ? '...' : ''}` : 'Previous article'}
                                >
                                    <ChevronLeftIcon className="h-5 w-5" />
                                </button>
                                <span className="text-sm text-gray-500 min-w-[60px] text-center">
                                    {currentIndex + 1} / {articles.length}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleNext}
                                    disabled={!hasNext}
                                    className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed"
                                    title={nextArticle ? `Next: ${nextArticle.title.substring(0, 50)}${nextArticle.title.length > 50 ? '...' : ''}` : 'Next article'}
                                >
                                    <ChevronRightIcon className="h-5 w-5" />
                                </button>
                            </div>
                        )}
                        <div>
                            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                                Article Viewer
                            </h2>
                            {reportTitle && (
                                <p className="text-sm text-gray-500 dark:text-gray-400">
                                    {reportTitle}
                                </p>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {/* Star button - only show if we have starring callback and a DB-backed article */}
                        {onToggleStar && articleId && isDbBacked && (
                            <StarButton
                                isStarred={(rawArticle as ReportArticle).is_starred ?? false}
                                onToggle={() => onToggleStar(articleId)}
                                size="md"
                            />
                        )}
                        <CitationMenu article={article} />
                        <button
                            type="button"
                            onClick={handleClose}
                            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"
                            title="Close (Escape)"
                        >
                            <XMarkIcon className="h-5 w-5" />
                        </button>
                    </div>
                </div>

                {/* Main content */}
                <div className="flex-1 flex overflow-hidden relative">
                    {/* Chat toggle button - fixed to lower left of modal */}
                    {articleChatContext && !isChatOpen && (
                        <button
                            type="button"
                            onClick={() => {
                                trackEvent('chat_open', { page: 'article_modal', pmid: article.pmid, article_id: article.id });
                                setIsChatOpen(true);
                            }}
                            className="absolute bottom-6 left-6 z-40 p-4 bg-blue-600 text-white rounded-full shadow-lg hover:bg-blue-700 transition-all hover:scale-110"
                            title="Ask Ira"
                        >
                            <ChatBubbleLeftRightIcon className="h-6 w-6" />
                        </button>
                    )}
                    {/* Inline Chat Tray */}
                    {articleChatContext && (
                        <ChatTray
                            isOpen={isChatOpen}
                            onOpenChange={(open) => {
                                if (!open) {
                                    trackEvent('chat_close', { page: 'article_modal', pmid: article.pmid, article_id: article.id });
                                }
                                setIsChatOpen(open);
                            }}
                            initialContext={articleChatContext}
                            payloadHandlers={chatPayloadHandlers}
                        />
                    )}

                    {/* Left sidebar - Article list (only if multiple articles) */}
                    {articles.length > 1 && (
                        <div className="w-64 flex-shrink-0 border-r border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 flex flex-col overflow-hidden">
                            <div className="flex-1 overflow-y-auto">
                                <div className="p-2">
                                    <div className="flex items-center justify-between px-2 py-1">
                                        <h3 className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                                            Articles ({articles.length})
                                        </h3>
                                        {isFiltered && (
                                            <span className="flex items-center gap-1 text-xs text-purple-600 dark:text-purple-400" title="Showing filtered results">
                                                <FunnelIcon className="h-3 w-3" />
                                                Filtered
                                            </span>
                                        )}
                                    </div>
                                    <div className="space-y-1">
                                        {articles.map((art, idx) => {
                                            const normalized = normalizeArticle(art);
                                            return (
                                                <button
                                                    type="button"
                                                    key={normalized.id}
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        setCurrentIndex(idx);
                                                    }}
                                                    className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${idx === currentIndex
                                                        ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-900 dark:text-blue-100'
                                                        : 'hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300'
                                                        }`}
                                                >
                                                    <div className="font-medium leading-tight line-clamp-2">
                                                        {truncateTitle(normalized.title, 50)}
                                                    </div>
                                                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                                        {getYearString(normalized.pub_year)} {normalized.journal && `• ${normalized.journal.substring(0, 15)}`}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Main panel */}
                    <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-gray-800">
                        {/* Article header section */}
                        <div className="flex-shrink-0 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-6 py-4">
                            {/* Title */}
                            <h1 className="text-xl font-bold text-gray-900 dark:text-white leading-tight">
                                {article.title}
                            </h1>

                            {/* Authors */}
                            <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                                {formatAuthors(article.authors)}
                            </p>

                            {/* Journal, Date, PMID row */}
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                                {article.journal && (
                                    <span className="text-gray-700 dark:text-gray-300 font-medium">{article.journal}</span>
                                )}
                                {article.pub_year && (
                                    <span className="text-gray-500 dark:text-gray-400">
                                        {formatArticleDate(article.pub_year, article.pub_month, article.pub_day)}
                                    </span>
                                )}
                                {article.pmid && (
                                    <a
                                        href={`https://pubmed.ncbi.nlm.nih.gov/${article.pmid}/`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() => trackEvent('article_link_click', { type: 'pubmed', pmid: article.pmid })}
                                        className="text-blue-600 dark:text-blue-400 font-mono hover:underline flex items-center gap-1"
                                    >
                                        PMID: {article.pmid}
                                        <ArrowTopRightOnSquareIcon className="h-3 w-3" />
                                    </a>
                                )}
                                {article.doi && (
                                    <a
                                        href={`https://doi.org/${article.doi}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() => trackEvent('article_link_click', { type: 'doi', pmid: article.pmid, doi: article.doi })}
                                        className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                                    >
                                        DOI: {article.doi}
                                        <ArrowTopRightOnSquareIcon className="h-3 w-3" />
                                    </a>
                                )}
                            </div>

                            {/* Collapsible details: Why This Article, AI Summary, Abstract */}
                            {(article.relevance_rationale || article.ai_summary || article.abstract) && (
                                <div className="mt-3">
                                    <button
                                        type="button"
                                        onClick={() => setDetailsExpanded(!detailsExpanded)}
                                        className="flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                                    >
                                        <ChevronDownIcon className={`h-4 w-4 transition-transform ${detailsExpanded ? '' : '-rotate-90'}`} />
                                        <span>
                                            {detailsExpanded ? 'Hide' : 'Show'} details
                                            {article.relevance_rationale && !detailsExpanded && (
                                                <span className="ml-2 text-xs text-blue-500">relevance</span>
                                            )}
                                            {article.ai_summary && !detailsExpanded && (
                                                <span className="ml-2 text-xs text-purple-500">summary</span>
                                            )}
                                            {article.abstract && !detailsExpanded && (
                                                <span className="ml-2 text-xs text-gray-400">abstract</span>
                                            )}
                                        </span>
                                    </button>

                                    {detailsExpanded && (
                                        <div className="mt-3 space-y-3 max-h-[40vh] overflow-y-auto">
                                            {/* Relevance Rationale */}
                                            {article.relevance_rationale && (
                                                <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-l-4 border-blue-400 dark:border-blue-600">
                                                    <p className="text-xs font-medium text-blue-600 dark:text-blue-400 uppercase tracking-wide mb-1">
                                                        Why This Article
                                                    </p>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                                                        {article.relevance_rationale}
                                                    </p>
                                                </div>
                                            )}

                                            {/* AI Summary */}
                                            {article.ai_summary && (
                                                <div className="p-3 bg-purple-50 dark:bg-purple-900/20 rounded-lg border-l-4 border-purple-400 dark:border-purple-600">
                                                    <p className="text-xs font-medium text-purple-600 dark:text-purple-400 uppercase tracking-wide mb-1">
                                                        AI Summary
                                                    </p>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                                                        {article.ai_summary}
                                                    </p>
                                                </div>
                                            )}

                                            {/* Abstract */}
                                            <div>
                                                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">
                                                    Abstract
                                                </p>
                                                {article.abstract ? (
                                                    <MarkdownRenderer
                                                        content={article.abstract}
                                                        className="text-sm"
                                                        compact
                                                    />
                                                ) : (
                                                    <p className="text-gray-500 dark:text-gray-400 italic text-sm">
                                                        No abstract available
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Tab bar */}
                        <div className="flex-shrink-0 flex items-center gap-1 px-4 pt-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                            {tabs.map(({ id, label, icon: Icon }) => (
                                <button
                                    type="button"
                                    key={id}
                                    onClick={() => {
                                        if (activeTab !== id) {
                                            trackEvent('article_tab_click', { tab: id, pmid: article.pmid, article_id: article.id });
                                        }
                                        setActiveTab(id);
                                    }}
                                    className={`flex items-center gap-2 px-4 py-2 rounded-t-lg text-sm font-medium transition-colors ${activeTab === id
                                        ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white'
                                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
                                        }`}
                                >
                                    <Icon className="h-4 w-4" />
                                    {label}
                                    {id === 'analysis' && stanceResult && (
                                        <span className={`ml-1 px-1.5 py-0.5 ${getStanceInfo(stanceResult.stance).bgColor} ${getStanceInfo(stanceResult.stance).color} rounded text-xs`}>
                                            {getStanceInfo(stanceResult.stance).label}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>

                        {/* Tab content */}
                        <div className="flex-1 overflow-y-auto">
                            {/* Analysis Tab */}
                            {activeTab === 'analysis' && (
                                <div className="h-full flex flex-col">
                                    {/* Empty state - no analysis yet */}
                                    {!stanceResult && !isAnalyzing && !analysisError && (
                                        <div className="flex-1 flex items-center justify-center">
                                            <div className="text-center max-w-md">
                                                <ScaleIcon className="h-12 w-12 mx-auto text-gray-400 mb-4" />
                                                <p className="text-gray-600 dark:text-gray-400 mb-4">
                                                    {!streamId
                                                        ? 'No research stream context available for litigation implications analysis'
                                                        : article.abstract
                                                            ? 'Run AI analysis to evaluate this article\'s stance'
                                                            : 'No abstract available for analysis'}
                                                </p>
                                                {article.abstract && streamId && (
                                                    <button
                                                        type="button"
                                                        onClick={runAnalysis}
                                                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
                                                    >
                                                        <BeakerIcon className="h-5 w-5" />
                                                        Run AI Analysis
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {/* Loading state */}
                                    {isAnalyzing && (
                                        <div className="flex-1 flex items-center justify-center">
                                            <div className="text-center">
                                                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
                                                <p className="text-gray-600 dark:text-gray-400">
                                                    Analyzing article stance...
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {/* Error state */}
                                    {analysisError && (
                                        <div className="p-4">
                                            <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                                                <p className="text-red-800 dark:text-red-200">{analysisError}</p>
                                                {streamId && article.abstract && (
                                                    <button
                                                        type="button"
                                                        onClick={runAnalysis}
                                                        className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 text-sm bg-red-600 text-white rounded-md hover:bg-red-700"
                                                    >
                                                        Try Again
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {/* Results state */}
                                    {stanceResult && (
                                        <div className="p-6">
                                            <StanceAnalysisDisplay result={stanceResult} />

                                            {/* Re-analyze button */}
                                            <div className="pt-4 mt-6 border-t border-gray-200 dark:border-gray-700">
                                                <button
                                                    type="button"
                                                    onClick={runAnalysis}
                                                    className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                                                >
                                                    <BeakerIcon className="h-4 w-4" />
                                                    Re-analyze
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Enrichments Tab — dev clearinghouse for all pipeline fields */}
                            {activeTab === 'enrichments' && (
                                <div className="h-full overflow-y-auto p-6 space-y-4">
                                    {(() => {
                                        const e = article?.ai_enrichments;
                                        const sections: { label: string; score?: string | null; value: React.ReactNode }[] = [];

                                        const formatScore = (v: unknown): string | null => {
                                            if (v == null || v === '') return null;
                                            const n = typeof v === 'number' ? v : parseFloat(String(v));
                                            return Number.isFinite(n) ? n.toFixed(2) : String(v);
                                        };

                                        // Article Summary
                                        sections.push({
                                            label: 'Article Summary',
                                            value: article?.ai_summary || e?.summary || null,
                                        });

                                        // Relevance — score in header, rationale in body
                                        sections.push({
                                            label: 'Relevance',
                                            score: formatScore(article?.relevance_score),
                                            value: article?.relevance_rationale || null,
                                        });

                                        // Stance Analysis
                                        const stance = e?.stance_analysis;
                                        if (stance) {
                                            sections.push({
                                                label: 'Stance Analysis',
                                                value: (
                                                    <div className="space-y-2 text-sm text-gray-700 dark:text-gray-300">
                                                        <div><span className="font-medium text-gray-900 dark:text-gray-100">Stance:</span> {stance.stance}</div>
                                                        <div><span className="font-medium text-gray-900 dark:text-gray-100">Confidence:</span> {typeof stance.confidence === 'number' ? (stance.confidence * 100).toFixed(0) + '%' : String(stance.confidence ?? '')}</div>
                                                        <div><span className="font-medium text-gray-900 dark:text-gray-100">Analysis:</span> {stance.analysis}</div>
                                                        {stance.key_factors?.length > 0 && (
                                                            <div>
                                                                <span className="font-medium text-gray-900 dark:text-gray-100">Key Factors:</span>
                                                                <ul className="list-disc ml-5 mt-1 space-y-0.5">
                                                                    {stance.key_factors.map((f: string, i: number) => <li key={i}>{f}</li>)}
                                                                </ul>
                                                            </div>
                                                        )}
                                                        {stance.relevant_quotes?.length > 0 && (
                                                            <div>
                                                                <span className="font-medium text-gray-900 dark:text-gray-100">Relevant Quotes:</span>
                                                                <ul className="list-disc ml-5 mt-1 space-y-0.5">
                                                                    {stance.relevant_quotes.map((q: string, i: number) => <li key={i} className="italic text-gray-600 dark:text-gray-400">"{q}"</li>)}
                                                                </ul>
                                                            </div>
                                                        )}
                                                    </div>
                                                ),
                                            });
                                        } else {
                                            sections.push({ label: 'Stance Analysis', value: null });
                                        }

                                        // Opinionated Summary
                                        sections.push({
                                            label: 'Opinionated Summary',
                                            value: e?.opinionated_summary || null,
                                        });

                                        // Salience — score in header, reason in body
                                        sections.push({
                                            label: 'Salience',
                                            score: formatScore(e?.salience_score),
                                            value: e?.salience_reason || null,
                                        });

                                        // Highlight Blurb
                                        const blurb = e?.highlight_blurb;
                                        if (blurb) {
                                            sections.push({
                                                label: 'Highlight Blurb',
                                                value: (
                                                    <div className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
                                                        <div><span className="font-medium text-gray-900 dark:text-gray-100">Headline:</span> {blurb.headline}</div>
                                                        <div><span className="font-medium text-gray-900 dark:text-gray-100">Takeaway:</span> {blurb.takeaway}</div>
                                                    </div>
                                                ),
                                            });
                                        } else {
                                            sections.push({ label: 'Highlight Blurb', value: null });
                                        }

                                        return sections.map(({ label, score, value }) => (
                                            <div key={label} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                                <div className="bg-gray-50 dark:bg-gray-800 px-4 py-2 flex items-center justify-between gap-3">
                                                    <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{label}</h4>
                                                    {score != null && (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
                                                            {score}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="px-4 py-3">
                                                    {value ? (
                                                        typeof value === 'string' ? (
                                                            <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{value}</p>
                                                        ) : value
                                                    ) : (
                                                        <p className="text-sm text-gray-400 dark:text-gray-500 italic">Not generated</p>
                                                    )}
                                                </div>
                                            </div>
                                        ));
                                    })()}
                                </div>
                            )}

                            {/* Notes Tab */}
                            {activeTab === 'notes' && (
                                <div className="h-full p-4">
                                    {reportId && articleId && isDbBacked ? (
                                        <ArticleNotes reportId={reportId} articleId={articleId} />
                                    ) : (
                                        <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                                            {!isDbBacked
                                                ? 'Notes are not available for workbench articles (not saved to database)'
                                                : 'Notes require a report context'}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Full Text Tab */}
                            {activeTab === 'links' && (
                                <div className="h-full flex flex-col">
                                    {/* Loading state */}
                                    {loadingFullText && (
                                        <div className="flex-1 flex items-center justify-center">
                                            <div className="text-center">
                                                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
                                                <p className="text-gray-600 dark:text-gray-400">
                                                    Fetching full text...
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {/* Full text content available */}
                                    {!loadingFullText && currentFullText?.full_text && (
                                        <div className="flex-1 flex flex-col min-h-0">
                                            <div className="flex-shrink-0 px-6 pt-4 pb-2 border-b border-gray-200 dark:border-gray-700 bg-green-50 dark:bg-green-900/20">
                                                <div className="flex items-center gap-2">
                                                    <CheckBadgeIcon className="h-5 w-5 text-green-600 dark:text-green-400" />
                                                    <span className="font-medium text-green-700 dark:text-green-300">
                                                        {currentFullText.source === 'database'
                                                            ? 'Full text (cached)'
                                                            : 'Full text from PubMed Central'}
                                                    </span>
                                                    {currentFullText.pmc_id && (
                                                        <span className="text-sm text-green-600 dark:text-green-400">
                                                            ({currentFullText.pmc_id})
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex-1 overflow-y-auto p-6">
                                                <MarkdownRenderer
                                                    content={currentFullText.full_text}
                                                    className="prose dark:prose-invert max-w-none"
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {/* No full text - show link sections */}
                                    {!loadingFullText && currentFullText && !currentFullText.full_text && (
                                        <div className="flex-1 overflow-y-auto p-6">
                                            {/* Info about no full text */}
                                            <div className="mb-6 px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                                                <p className="text-amber-700 dark:text-amber-300 text-sm">
                                                    {currentFullText.error || 'Full text is not available in our database or PubMed Central.'}
                                                </p>
                                            </div>

                                            {/* Section 1: Alternative Full Text Sources from PubMed */}
                                            <div className="mb-6">
                                                <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">
                                                    Alternative Full Text Sources
                                                </h2>
                                                <div className="space-y-2 max-w-xl">
                                                    {fullTextOnlyLinks.length > 0 ? (
                                                        fullTextOnlyLinks.map((link, idx) => (
                                                            <a
                                                                key={`${link.provider}-${idx}`}
                                                                href={link.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                onClick={() => trackEvent('article_link_click', { type: 'fulltext', provider: link.provider, pmid: article.pmid, is_free: link.is_free })}
                                                                className={`block px-4 py-3 rounded-lg ${link.is_free
                                                                    ? 'bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 hover:bg-green-100 dark:hover:bg-green-900/30'
                                                                    : 'bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800'
                                                                    }`}
                                                            >
                                                                <div className="flex items-center justify-between">
                                                                    <div className="flex items-center gap-2">
                                                                        {link.is_free && <CheckBadgeIcon className="h-5 w-5 text-green-600 dark:text-green-400" />}
                                                                        <span className={`font-medium ${link.is_free ? 'text-green-700 dark:text-green-300' : 'text-gray-700 dark:text-gray-300'}`}>
                                                                            {link.provider}
                                                                        </span>
                                                                    </div>
                                                                    <ArrowTopRightOnSquareIcon className={`h-5 w-5 ${link.is_free ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'}`} />
                                                                </div>
                                                                <p className={`text-sm mt-1 ${link.is_free ? 'text-green-600 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'}`}>
                                                                    {link.is_free ? 'Free full text' : 'May require subscription'}
                                                                </p>
                                                            </a>
                                                        ))
                                                    ) : (
                                                        <p className="text-sm text-gray-500 dark:text-gray-400 px-1">
                                                            No full text sources found via PubMed LinkOut.
                                                        </p>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Section 2: Publisher via DOI */}
                                            {article.doi && (
                                                <div className="mb-6">
                                                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">
                                                        Publisher (via DOI)
                                                    </h2>
                                                    <div className="max-w-xl">
                                                        <a
                                                            href={`https://doi.org/${article.doi}`}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            onClick={() => trackEvent('article_link_click', { type: 'doi', pmid: article.pmid, doi: article.doi })}
                                                            className="block px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/30"
                                                        >
                                                            <div className="flex items-center justify-between">
                                                                <span className="font-medium text-amber-700 dark:text-amber-300">
                                                                    {article.doi}
                                                                </span>
                                                                <ArrowTopRightOnSquareIcon className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                                                            </div>
                                                            <p className="text-sm text-amber-600 dark:text-amber-400 mt-1">
                                                                May require subscription or purchase
                                                            </p>
                                                        </a>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Resources Tab */}
                            {activeTab === 'resources' && (
                                <div className="h-full flex flex-col">
                                    {/* Loading state */}
                                    {loadingFullText && !currentFullText && (
                                        <div className="flex-1 flex items-center justify-center">
                                            <div className="text-center">
                                                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
                                                <p className="text-gray-600 dark:text-gray-400">
                                                    Loading resources...
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {/* Resources content */}
                                    {!loadingFullText && (
                                        <div className="flex-1 overflow-y-auto p-6">
                                            {additionalResourceLinks.length > 0 ? (
                                                <>
                                                    <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                                                        Additional resources related to this article from PubMed LinkOut.
                                                    </p>
                                                    {/* Group by category */}
                                                    {Object.entries(
                                                        additionalResourceLinks.reduce<Record<string, typeof additionalResourceLinks>>((groups, link) => {
                                                            const category = link.categories[0] || 'Other';
                                                            if (!groups[category]) groups[category] = [];
                                                            groups[category].push(link);
                                                            return groups;
                                                        }, {})
                                                    ).map(([category, links]) => (
                                                        <div key={category} className="mb-6">
                                                            <h3 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">
                                                                {category}
                                                            </h3>
                                                            <div className="space-y-2 max-w-xl">
                                                                {links.map((link, idx) => (
                                                                    <a
                                                                        key={`${link.provider}-${idx}`}
                                                                        href={link.url}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        onClick={() => trackEvent('article_link_click', { type: 'resource', provider: link.provider, pmid: article.pmid, category })}
                                                                        className="block px-4 py-3 bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                                                                    >
                                                                        <div className="flex items-center justify-between">
                                                                            <span className="font-medium text-gray-700 dark:text-gray-300">
                                                                                {link.provider}
                                                                            </span>
                                                                            <ArrowTopRightOnSquareIcon className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                                                                        </div>
                                                                    </a>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    ))}
                                                </>
                                            ) : (
                                                <div className="text-center py-12">
                                                    <BookOpenIcon className="h-12 w-12 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
                                                    <p className="text-gray-500 dark:text-gray-400">
                                                        No additional resources available for this article.
                                                    </p>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

            </div>
        </div>
    );
}
