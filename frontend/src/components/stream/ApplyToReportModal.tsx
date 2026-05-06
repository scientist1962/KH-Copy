/**
 * Apply to Report Modal - Review current content and apply new AI-generated content
 *
 * Handles all four prompt types:
 * - article_summary: Multiple articles, select which to apply
 * - category_summary: Multiple categories, select which to apply
 * - executive_summary: Single summary, apply or cancel
 * - stance_analysis: Multiple articles, select which stance analyses to apply
 *
 * Flow:
 * 1. Loading - Fetches current content
 * 2. Review - Shows current content in clean card format
 * 3. Generating - User clicks generate, AI creates new content
 * 4. Compare - Side-by-side comparison, user selects which to apply
 * 5. Saving - Applies selected content to the report
 * 6. Success - Shows completion message
 */

import { useState, useEffect } from 'react';
import {
    XMarkIcon,
    ArrowPathIcon,
    CheckIcon,
    ExclamationTriangleIcon,
    SparklesIcon,
    CheckCircleIcon,
    MinusCircleIcon,
    DocumentTextIcon,
} from '@heroicons/react/24/outline';
import {
    getCurrentCategorySummaries,
    getCurrentExecutiveSummary,
    previewExecutiveSummary,
    saveExecutiveSummary,
    previewCategorySummaries,
    saveCategorySummaries,
    getCurrentEnrichments,
    previewEnrichments,
    batchUpdateEnrichments,
    EnrichmentArticleItem,
    EnrichmentPreviewItem,
    EnrichmentType,
    CurrentCategorySummaryItem,
    CategorySummaryPreviewItem,
    RegenerateSummariesLLMConfig
} from '../../lib/api/curationApi';
import { PromptTemplate } from '../../types/research-stream';
import { showErrorToast } from '../../lib/errorToast';
import { getYearString } from '../../utils/dateUtils';

type PromptType = 'article_summary' | 'category_summary' | 'executive_summary' | 'stance_analysis' | 'opinionated_summary' | 'salience_score' | 'highlight_blurb';

interface ApplyToReportModalProps {
    isOpen: boolean;
    onClose: () => void;
    reportId: number;
    promptType: PromptType;
    prompt: PromptTemplate;
    llmConfig?: RegenerateSummariesLLMConfig;
}

type ModalStage = 'loading' | 'review' | 'generating' | 'compare' | 'saving' | 'success';

// Type for executive summary preview
interface ExecutivePreview {
    current: string | null;
    new: string | null;
    error: string | null;
}

export default function ApplyToReportModal({
    isOpen,
    onClose,
    reportId,
    promptType,
    prompt,
    llmConfig
}: ApplyToReportModalProps) {
    const [stage, setStage] = useState<ModalStage>('loading');
    const [reportName, setReportName] = useState<string>('');
    const [error, setError] = useState<string | null>(null);
    const [updateCount, setUpdateCount] = useState<number>(0);


    // Category summary state
    const [currentCategories, setCurrentCategories] = useState<CurrentCategorySummaryItem[]>([]);
    const [categoryPreviews, setCategoryPreviews] = useState<CategorySummaryPreviewItem[]>([]);
    const [selectedCategoryIds, setSelectedCategoryIds] = useState<Set<string>>(new Set());

    // Executive summary state
    const [currentExecutiveSummary, setCurrentExecutiveSummary] = useState<string | null>(null);
    const [executivePreview, setExecutivePreview] = useState<ExecutivePreview | null>(null);

    // Stance analysis state
    // Enrichment state (stance_analysis, opinionated_summary, salience_score, highlight_blurb)
    const [enrichmentArticles, setEnrichmentArticles] = useState<EnrichmentArticleItem[]>([]);
    const [enrichmentPreviews, setEnrichmentPreviews] = useState<EnrichmentPreviewItem[]>([]);
    const [selectedEnrichmentIds, setSelectedEnrichmentIds] = useState<Set<number>>(new Set());

    // Reset state when modal opens
    useEffect(() => {
        if (isOpen) {
            setStage('loading');
            setReportName('');
            setError(null);
            setUpdateCount(0);
            setCurrentCategories([]);
            setCategoryPreviews([]);
            setSelectedCategoryIds(new Set());
            setCurrentExecutiveSummary(null);
            setExecutivePreview(null);
            setEnrichmentArticles([]);
            setEnrichmentPreviews([]);
            setSelectedEnrichmentIds(new Set());

            // Fetch current data based on prompt type
            if (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') {
                fetchCurrentEnrichments();
            } else if (promptType === 'category_summary') {
                fetchCurrentCategorySummaries();
            } else if (promptType === 'executive_summary') {
                fetchCurrentExecutiveSummary();
            }
        }
    }, [isOpen, reportId, promptType]);

    const fetchCurrentCategorySummaries = async () => {
        try {
            const response = await getCurrentCategorySummaries(reportId);
            setReportName(response.report_name);
            setCurrentCategories(response.categories);
            setStage('review');
        } catch (err: any) {
            console.error('Error fetching current category summaries:', err);
            setError(err.message || 'Failed to load current category summaries');
            setStage('review');
        }
    };

    const fetchCurrentExecutiveSummary = async () => {
        try {
            const response = await getCurrentExecutiveSummary(reportId);
            setReportName(response.report_name);
            setCurrentExecutiveSummary(response.current_summary);
            setStage('review');
        } catch (err: any) {
            console.error('Error fetching current executive summary:', err);
            setError(err.message || 'Failed to load current executive summary');
            setStage('review');
        }
    };

    const fetchCurrentEnrichments = async () => {
        try {
            const response = await getCurrentEnrichments(reportId, promptType as EnrichmentType);
            setReportName(response.report_name);
            setEnrichmentArticles(response.articles);
            setStage('review');
        } catch (err: any) {
            console.error('Error fetching current enrichments:', err);
            setError(err.message || 'Failed to load current data');
            setStage('review');
        }
    };

    const handleGeneratePreview = async () => {
        setStage('generating');
        setError(null);

        try {
            const requestBody = { prompt, llm_config: llmConfig };

            if (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') {
                const response = await previewEnrichments(reportId, promptType as EnrichmentType, requestBody);
                setEnrichmentPreviews(response.previews);
                const allSuccessful = new Set(
                    response.previews
                        .filter(p => p.new_value != null && !p.error)
                        .map(p => p.article_id)
                );
                setSelectedEnrichmentIds(allSuccessful);
                setStage('compare');

            } else if (promptType === 'category_summary') {
                const response = await previewCategorySummaries(reportId, requestBody);
                setReportName(response.report_name);
                setCategoryPreviews(response.previews);
                const allSuccessful = new Set(
                    response.previews
                        .filter(p => p.new_summary && !p.error)
                        .map(p => p.category_id)
                );
                setSelectedCategoryIds(allSuccessful);
                setStage('compare');

            } else if (promptType === 'executive_summary') {
                const response = await previewExecutiveSummary(reportId, requestBody);
                setReportName(response.report_name);
                setExecutivePreview({
                    current: response.current_summary,
                    new: response.new_summary,
                    error: response.error,
                });
                setStage('compare');

            }
        } catch (err: any) {
            console.error('Error generating preview:', err);
            setError(err.message || 'Failed to generate preview');
            setStage('review');
        }
    };

    const handleApplySelected = async () => {
        setStage('saving');
        setError(null);

        try {
            if (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') {
                if (selectedEnrichmentIds.size === 0) {
                    showErrorToast(new Error('No articles selected'), 'Please select at least one article');
                    setStage('compare');
                    return;
                }

                const updates = enrichmentPreviews
                    .filter(p => selectedEnrichmentIds.has(p.article_id) && p.new_value != null)
                    .map(p => ({
                        article_id: p.article_id,
                        value: p.new_value,
                    }));

                const result = await batchUpdateEnrichments(reportId, promptType as EnrichmentType, { updates });
                setUpdateCount(result.updated_count);

            } else if (promptType === 'category_summary') {
                if (selectedCategoryIds.size === 0) {
                    showErrorToast(new Error('No categories selected'), 'Please select at least one category');
                    setStage('compare');
                    return;
                }

                const updates = categoryPreviews
                    .filter(p => selectedCategoryIds.has(p.category_id) && p.new_summary)
                    .map(p => ({
                        category_id: p.category_id,
                        summary: p.new_summary!
                    }));

                const result = await saveCategorySummaries(reportId, { updates });
                setUpdateCount(result.updated_count);

            } else if (promptType === 'executive_summary') {
                if (!executivePreview?.new) {
                    showErrorToast(new Error('No summary generated'), 'Please generate a new summary first');
                    setStage('compare');
                    return;
                }

                await saveExecutiveSummary(reportId, { summary: executivePreview.new });
                setUpdateCount(1);

            }

            setStage('success');
        } catch (err: any) {
            console.error('Error applying changes:', err);
            setError(err.message || 'Failed to apply changes');
            setStage('compare');
        }
    };

    const handleToggleCategorySelection = (categoryId: string) => {
        setSelectedCategoryIds(prev => {
            const next = new Set(prev);
            if (next.has(categoryId)) {
                next.delete(categoryId);
            } else {
                next.add(categoryId);
            }
            return next;
        });
    };

    const handleSelectAllCategories = () => {
        const allSuccessful = new Set(
            categoryPreviews
                .filter(p => p.new_summary && !p.error)
                .map(p => p.category_id)
        );
        setSelectedCategoryIds(allSuccessful);
    };

    const handleSelectNoneCategories = () => {
        setSelectedCategoryIds(new Set());
    };


    if (!isOpen) return null;

    const getTitle = () => {
        switch (promptType) {
            case 'article_summary': return 'Apply Article Summaries';
            case 'category_summary': return 'Apply Category Summaries';
            case 'executive_summary': return 'Apply Executive Summary';
            case 'stance_analysis': return 'Apply Litigation Implications';
            case 'opinionated_summary': return 'Apply Opinionated Summaries';
            case 'salience_score': return 'Apply Salience Scores';
            case 'highlight_blurb': return 'Apply Highlight Blurbs';
            default: return 'Apply Changes';
        }
    };

    const getItemLabel = () => {
        switch (promptType) {
            case 'article_summary': return 'article';
            case 'category_summary': return 'category';
            case 'executive_summary': return 'executive';
            case 'stance_analysis': return 'litigation implications';
            case 'opinionated_summary': return 'opinionated summary';
            case 'salience_score': return 'salience score';
            case 'highlight_blurb': return 'highlight blurb';
            default: return 'item';
        }
    };

    const categorySuccessCount = categoryPreviews.filter(p => p.new_summary && !p.error).length;
    const categoryErrorCount = categoryPreviews.filter(p => p.error).length;

    return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl w-[calc(100vw-4rem)] max-w-[1400px] h-[calc(100vh-4rem)] flex flex-col">
                {/* Header */}
                <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                    <div className="flex items-center gap-3">
                        <SparklesIcon className="h-6 w-6 text-purple-500" />
                        <div>
                            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                                {getTitle()}
                            </h3>
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {reportName || `Report #${reportId}`}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
                    >
                        <XMarkIcon className="h-5 w-5 text-gray-500" />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-6">
                    {/* Loading Stage */}
                    {stage === 'loading' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-blue-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                                Loading...
                            </h4>
                            <p className="text-gray-600 dark:text-gray-400">
                                Fetching current data from the report.
                            </p>
                        </div>
                    )}

                    {/* Review Stage - Article Summary — REMOVED, use generic enrichment review */}
                    {false && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <span className="font-medium text-gray-900 dark:text-white">{currentArticles.length}</span> articles
                                    </span>
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <DocumentTextIcon className="h-4 w-4 inline mr-1" />
                                        {articlesWithSummaries} with summaries
                                    </span>
                                </div>
                                <button
                                    onClick={handleGeneratePreview}
                                    disabled={currentArticles.length === 0}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                                >
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Summaries
                                </button>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            {currentArticles.length === 0 && !error && (
                                <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                                    No articles found in this report.
                                </div>
                            )}

                            <div className="space-y-3">
                                {currentArticles.map((article) => (
                                    <div
                                        key={article.article_id}
                                        className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden"
                                    >
                                        <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium text-gray-900 dark:text-white">
                                                        {article.title}
                                                    </p>
                                                    <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 dark:text-gray-400">
                                                        {article.pmid && <span>PMID: {article.pmid}</span>}
                                                        {article.journal && <span>{article.journal}</span>}
                                                        {article.pub_year && <span>{getYearString(article.pub_year)}</span>}
                                                    </div>
                                                </div>
                                                {article.current_summary ? (
                                                    <span className="px-2 py-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded flex-shrink-0">
                                                        Has Summary
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded flex-shrink-0">
                                                        No Summary
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <div className="p-4">
                                            {article.current_summary ? (
                                                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                    {article.current_summary}
                                                </p>
                                            ) : (
                                                <p className="text-sm text-gray-400 dark:text-gray-500 italic">
                                                    No summary available.
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Review Stage - Category Summary */}
                    {stage === 'review' && promptType === 'category_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <span className="font-medium text-gray-900 dark:text-white">{currentCategories.length}</span> categories
                                    </span>
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <DocumentTextIcon className="h-4 w-4 inline mr-1" />
                                        {currentCategories.filter(c => c.current_summary).length} with summaries
                                    </span>
                                </div>
                                <button
                                    onClick={handleGeneratePreview}
                                    disabled={currentCategories.length === 0}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                                >
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Summaries
                                </button>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            {currentCategories.length === 0 && !error && (
                                <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                                    No categories configured for this stream.
                                </div>
                            )}

                            <div className="space-y-3">
                                {currentCategories.map((category) => (
                                    <div
                                        key={category.category_id}
                                        className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden"
                                    >
                                        <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium text-gray-900 dark:text-white">
                                                        {category.category_name}
                                                    </p>
                                                </div>
                                                {category.current_summary ? (
                                                    <span className="px-2 py-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded flex-shrink-0">
                                                        Has Summary
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded flex-shrink-0">
                                                        No Summary
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <div className="p-4">
                                            {category.current_summary ? (
                                                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                    {category.current_summary}
                                                </p>
                                            ) : (
                                                <p className="text-sm text-gray-400 dark:text-gray-500 italic">
                                                    No summary available.
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Review Stage - Executive Summary */}
                    {stage === 'review' && promptType === 'executive_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <DocumentTextIcon className="h-4 w-4 inline mr-1" />
                                        {currentExecutiveSummary ? 'Has executive summary' : 'No executive summary'}
                                    </span>
                                </div>
                                <button
                                    onClick={handleGeneratePreview}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors flex items-center gap-2"
                                >
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Summary
                                </button>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            <div className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                    <div className="flex items-center justify-between">
                                        <p className="font-medium text-gray-900 dark:text-white">
                                            Current Executive Summary
                                        </p>
                                        {currentExecutiveSummary ? (
                                            <span className="px-2 py-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded">
                                                Has Summary
                                            </span>
                                        ) : (
                                            <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">
                                                No Summary
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="p-4">
                                    {currentExecutiveSummary ? (
                                        <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                            {currentExecutiveSummary}
                                        </p>
                                    ) : (
                                        <p className="text-sm text-gray-400 dark:text-gray-500 italic">
                                            No executive summary available yet.
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Enrichment prompt types — review stage with article list */}
                    {stage === 'review' && (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <span className="font-medium text-gray-900 dark:text-white">{enrichmentArticles.length}</span> articles
                                    {' \u2014 '}
                                    <span className="font-medium">{enrichmentArticles.filter(a => a.current_value != null).length}</span> with existing values
                                </span>
                                <button
                                    onClick={handleGeneratePreview}
                                    disabled={enrichmentArticles.length === 0}
                                    className="px-5 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                                >
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Values
                                </button>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            <div className="space-y-3">
                                {enrichmentArticles.map((article) => (
                                    <div key={article.article_id} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                        <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                            <p className="font-medium text-gray-900 dark:text-white text-sm">{article.title}</p>
                                            <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 dark:text-gray-400">
                                                {article.pmid && <span>PMID: {article.pmid}</span>}
                                                {article.journal && <span>{article.journal}</span>}
                                            </div>
                                        </div>
                                        <div className="p-4">
                                            {article.current_value != null ? (
                                                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                    {typeof article.current_value === 'string'
                                                        ? article.current_value
                                                        : JSON.stringify(article.current_value, null, 2)}
                                                </p>
                                            ) : (
                                                <p className="text-sm text-gray-400 dark:text-gray-500 italic">No value yet</p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Generating Stage */}
                    {stage === 'generating' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-purple-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                                Generating...
                            </h4>
                            <p className="text-gray-600 dark:text-gray-400">
                                {promptType === 'article_summary' && `Processing ${currentArticles.length} articles.`}
                                {promptType === 'category_summary' && `Processing ${currentCategories.length} categories.`}
                                {promptType === 'executive_summary' && 'Processing executive summary.'}
                                {promptType === 'stance_analysis' && `Analyzing ${enrichmentArticles.length} articles.`}
                                {' '}This may take a moment.
                            </p>
                        </div>
                    )}

                    {/* Compare Stage - Article Summary (REMOVED — handled by generic enrichment compare) */}
                    {false && promptType === 'article_summary__removed' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <span className="font-medium text-gray-900 dark:text-white">{articlePreviews.length}</span> articles
                                    </span>
                                    <span className="text-sm text-green-600 dark:text-green-400">
                                        <CheckCircleIcon className="h-4 w-4 inline mr-1" />
                                        {articleSuccessCount} generated
                                    </span>
                                    {articleErrorCount > 0 && (
                                        <span className="text-sm text-red-600 dark:text-red-400">
                                            <ExclamationTriangleIcon className="h-4 w-4 inline mr-1" />
                                            {articleErrorCount} errors
                                        </span>
                                    )}
                                    <span className="text-sm text-purple-600 dark:text-purple-400">
                                        <CheckIcon className="h-4 w-4 inline mr-1" />
                                        {selectedArticleIds.size} selected
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button onClick={handleSelectAllArticles} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                                        Select All
                                    </button>
                                    <span className="text-gray-300 dark:text-gray-600">|</span>
                                    <button onClick={handleSelectNoneArticles} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                                        Select None
                                    </button>
                                </div>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            <div className="space-y-4">
                                {articlePreviews.map((preview) => (
                                    <div
                                        key={preview.article_id}
                                        className={`border rounded-lg overflow-hidden ${
                                            selectedArticleIds.has(preview.article_id)
                                                ? 'border-purple-500 dark:border-purple-400'
                                                : 'border-gray-200 dark:border-gray-700'
                                        }`}
                                    >
                                        <div
                                            className={`px-4 py-3 flex items-center gap-3 cursor-pointer ${
                                                selectedArticleIds.has(preview.article_id)
                                                    ? 'bg-purple-50 dark:bg-purple-900/20'
                                                    : 'bg-gray-50 dark:bg-gray-800'
                                            }`}
                                            onClick={() => preview.new_summary && !preview.error && handleToggleArticleSelection(preview.article_id)}
                                        >
                                            <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 ${
                                                preview.error
                                                    ? 'bg-red-100 dark:bg-red-900/30'
                                                    : !preview.new_summary
                                                        ? 'bg-gray-100 dark:bg-gray-700'
                                                        : selectedArticleIds.has(preview.article_id)
                                                            ? 'bg-purple-600'
                                                            : 'border-2 border-gray-300 dark:border-gray-600'
                                            }`}>
                                                {preview.error ? (
                                                    <ExclamationTriangleIcon className="h-3 w-3 text-red-600 dark:text-red-400" />
                                                ) : !preview.new_summary ? (
                                                    <MinusCircleIcon className="h-3 w-3 text-gray-400" />
                                                ) : selectedArticleIds.has(preview.article_id) ? (
                                                    <CheckIcon className="h-3 w-3 text-white" />
                                                ) : null}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="font-medium text-gray-900 dark:text-white truncate">{preview.title}</p>
                                                {preview.pmid && <p className="text-xs text-gray-500 dark:text-gray-400">PMID: {preview.pmid}</p>}
                                            </div>
                                            {preview.error ? (
                                                <span className="px-2 py-1 text-xs bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded">Error</span>
                                            ) : !preview.new_summary ? (
                                                <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">No Change</span>
                                            ) : preview.current_summary === preview.new_summary ? (
                                                <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">Same</span>
                                            ) : (
                                                <span className="px-2 py-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded">New</span>
                                            )}
                                        </div>
                                        {preview.error && (
                                            <div className="px-4 py-2 bg-red-50 dark:bg-red-900/10 text-sm text-red-700 dark:text-red-300">{preview.error}</div>
                                        )}
                                        {!preview.error && preview.new_summary && (
                                            <div className="grid grid-cols-2 divide-x divide-gray-200 dark:divide-gray-700">
                                                <div className="p-4">
                                                    <h5 className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Current</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {preview.current_summary || <span className="italic text-gray-400">No current summary</span>}
                                                    </p>
                                                </div>
                                                <div className="p-4 bg-green-50/50 dark:bg-green-900/10">
                                                    <h5 className="text-xs font-medium text-green-600 dark:text-green-400 uppercase tracking-wide mb-2">New</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{preview.new_summary}</p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Compare Stage - Category Summary */}
                    {stage === 'compare' && promptType === 'category_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <span className="font-medium text-gray-900 dark:text-white">{categoryPreviews.length}</span> categories
                                    </span>
                                    <span className="text-sm text-green-600 dark:text-green-400">
                                        <CheckCircleIcon className="h-4 w-4 inline mr-1" />
                                        {categorySuccessCount} generated
                                    </span>
                                    {categoryErrorCount > 0 && (
                                        <span className="text-sm text-red-600 dark:text-red-400">
                                            <ExclamationTriangleIcon className="h-4 w-4 inline mr-1" />
                                            {categoryErrorCount} errors
                                        </span>
                                    )}
                                    <span className="text-sm text-purple-600 dark:text-purple-400">
                                        <CheckIcon className="h-4 w-4 inline mr-1" />
                                        {selectedCategoryIds.size} selected
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button onClick={handleSelectAllCategories} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                                        Select All
                                    </button>
                                    <span className="text-gray-300 dark:text-gray-600">|</span>
                                    <button onClick={handleSelectNoneCategories} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                                        Select None
                                    </button>
                                </div>
                            </div>

                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            <div className="space-y-4">
                                {categoryPreviews.map((preview) => (
                                    <div
                                        key={preview.category_id}
                                        className={`border rounded-lg overflow-hidden ${
                                            selectedCategoryIds.has(preview.category_id)
                                                ? 'border-purple-500 dark:border-purple-400'
                                                : 'border-gray-200 dark:border-gray-700'
                                        }`}
                                    >
                                        <div
                                            className={`px-4 py-3 flex items-center gap-3 cursor-pointer ${
                                                selectedCategoryIds.has(preview.category_id)
                                                    ? 'bg-purple-50 dark:bg-purple-900/20'
                                                    : 'bg-gray-50 dark:bg-gray-800'
                                            }`}
                                            onClick={() => preview.new_summary && !preview.error && handleToggleCategorySelection(preview.category_id)}
                                        >
                                            <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 ${
                                                preview.error
                                                    ? 'bg-red-100 dark:bg-red-900/30'
                                                    : !preview.new_summary
                                                        ? 'bg-gray-100 dark:bg-gray-700'
                                                        : selectedCategoryIds.has(preview.category_id)
                                                            ? 'bg-purple-600'
                                                            : 'border-2 border-gray-300 dark:border-gray-600'
                                            }`}>
                                                {preview.error ? (
                                                    <ExclamationTriangleIcon className="h-3 w-3 text-red-600 dark:text-red-400" />
                                                ) : !preview.new_summary ? (
                                                    <MinusCircleIcon className="h-3 w-3 text-gray-400" />
                                                ) : selectedCategoryIds.has(preview.category_id) ? (
                                                    <CheckIcon className="h-3 w-3 text-white" />
                                                ) : null}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="font-medium text-gray-900 dark:text-white">{preview.category_name}</p>
                                            </div>
                                            {preview.error ? (
                                                <span className="px-2 py-1 text-xs bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded">Error</span>
                                            ) : !preview.new_summary ? (
                                                <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">No Change</span>
                                            ) : (
                                                <span className="px-2 py-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded">New</span>
                                            )}
                                        </div>
                                        {preview.error && (
                                            <div className="px-4 py-2 bg-red-50 dark:bg-red-900/10 text-sm text-red-700 dark:text-red-300">{preview.error}</div>
                                        )}
                                        {!preview.error && preview.new_summary && (
                                            <div className="grid grid-cols-2 divide-x divide-gray-200 dark:divide-gray-700">
                                                <div className="p-4">
                                                    <h5 className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Current</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {preview.current_summary || <span className="italic text-gray-400">No current summary</span>}
                                                    </p>
                                                </div>
                                                <div className="p-4 bg-green-50/50 dark:bg-green-900/10">
                                                    <h5 className="text-xs font-medium text-green-600 dark:text-green-400 uppercase tracking-wide mb-2">New</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{preview.new_summary}</p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Compare Stage - Executive Summary */}
                    {stage === 'compare' && promptType === 'executive_summary' && executivePreview && (
                        <div className="space-y-4">
                            {error && (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}

                            {executivePreview.error ? (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg">
                                    <p className="font-medium">Error generating executive summary:</p>
                                    <p className="text-sm mt-1">{executivePreview.error}</p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 gap-6">
                                    <div className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                        <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                            <h5 className="font-medium text-gray-900 dark:text-white">Current Executive Summary</h5>
                                        </div>
                                        <div className="p-4">
                                            <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                {executivePreview.current || <span className="italic text-gray-400">No current summary</span>}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="border border-green-300 dark:border-green-700 rounded-lg overflow-hidden">
                                        <div className="px-4 py-3 bg-green-50 dark:bg-green-900/20">
                                            <h5 className="font-medium text-green-700 dark:text-green-300">New Executive Summary</h5>
                                        </div>
                                        <div className="p-4 bg-green-50/50 dark:bg-green-900/10">
                                            <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                {executivePreview.new || <span className="italic text-gray-400">Failed to generate</span>}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Enrichment Compare Stage */}
                    {stage === 'compare' && (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <div className="flex items-center gap-4">
                                    <span className="text-sm text-gray-600 dark:text-gray-400">
                                        <span className="font-medium text-gray-900 dark:text-white">
                                            {enrichmentPreviews.filter(p => p.new_value != null).length}
                                        </span> of {enrichmentPreviews.length} generated successfully
                                    </span>
                                    <button
                                        onClick={() => {
                                            const all = new Set(enrichmentPreviews.filter(p => p.new_value != null).map(p => p.article_id));
                                            setSelectedEnrichmentIds(prev => prev.size === all.size ? new Set() : all);
                                        }}
                                        className="text-xs text-purple-600 dark:text-purple-400 hover:underline"
                                    >
                                        {selectedEnrichmentIds.size === enrichmentPreviews.filter(p => p.new_value != null).length ? 'Deselect All' : 'Select All'}
                                    </button>
                                </div>
                            </div>

                            <div className="space-y-3">
                                {enrichmentPreviews.map((preview) => (
                                    <div key={preview.article_id} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                        <div
                                            className={`px-4 py-3 flex items-center justify-between cursor-pointer ${
                                                selectedEnrichmentIds.has(preview.article_id)
                                                    ? 'bg-purple-50 dark:bg-purple-900/20'
                                                    : 'bg-gray-50 dark:bg-gray-800'
                                            }`}
                                            onClick={() => {
                                                if (preview.new_value == null) return;
                                                setSelectedEnrichmentIds(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(preview.article_id)) next.delete(preview.article_id);
                                                    else next.add(preview.article_id);
                                                    return next;
                                                });
                                            }}
                                        >
                                            <div className="flex items-center gap-3 flex-1 min-w-0">
                                                {preview.new_value != null ? (
                                                    selectedEnrichmentIds.has(preview.article_id) ? (
                                                        <CheckCircleIcon className="h-5 w-5 text-purple-600 flex-shrink-0" />
                                                    ) : (
                                                        <MinusCircleIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
                                                    )
                                                ) : (
                                                    <ExclamationTriangleIcon className="h-5 w-5 text-red-400 flex-shrink-0" />
                                                )}
                                                <div className="min-w-0">
                                                    <p className="font-medium text-gray-900 dark:text-white text-sm truncate">{preview.title}</p>
                                                    {preview.pmid && <span className="text-xs text-gray-500">PMID: {preview.pmid}</span>}
                                                </div>
                                            </div>
                                        </div>
                                        {preview.error ? (
                                            <div className="p-3 bg-red-50 dark:bg-red-900/10 text-red-600 dark:text-red-400 text-xs">
                                                {preview.error}
                                            </div>
                                        ) : preview.new_value != null && (
                                            <div className="grid grid-cols-2 divide-x divide-gray-200 dark:divide-gray-700">
                                                <div className="p-4">
                                                    <h5 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Current</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {preview.current_value != null
                                                            ? (typeof preview.current_value === 'string' ? preview.current_value : JSON.stringify(preview.current_value, null, 2))
                                                            : <span className="italic text-gray-400">None</span>}
                                                    </p>
                                                </div>
                                                <div className="p-4 bg-orange-50/50 dark:bg-orange-900/10">
                                                    <h5 className="text-xs font-medium text-orange-600 dark:text-orange-400 uppercase tracking-wide mb-2">New</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {typeof preview.new_value === 'string' ? preview.new_value : JSON.stringify(preview.new_value, null, 2)}
                                                    </p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Saving Stage */}
                    {stage === 'saving' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-purple-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                                Applying Changes...
                            </h4>
                            <p className="text-gray-600 dark:text-gray-400">
                                {promptType === 'article_summary' && `Saving ${selectedArticleIds.size} article summaries.`}
                                {promptType === 'category_summary' && `Saving ${selectedCategoryIds.size} category summaries.`}
                                {promptType === 'executive_summary' && 'Saving executive summary.'}
                                {promptType === 'stance_analysis' && `Saving ${selectedEnrichmentIds.size} stance analyses.`}
                                {(promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') && `Saving ${selectedEnrichmentIds.size} updates.`}
                            </p>
                        </div>
                    )}

                    {/* Success Stage */}
                    {stage === 'success' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <CheckCircleIcon className="h-16 w-16 text-green-500 mx-auto mb-4" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                                Update Complete
                            </h4>
                            <p className="text-gray-600 dark:text-gray-400 mb-2">
                                {promptType === 'executive_summary' ? (
                                    'Successfully updated the executive summary.'
                                ) : promptType === 'stance_analysis' ? (
                                    <>Successfully updated <span className="font-semibold text-green-600 dark:text-green-400">{updateCount}</span> stance {updateCount === 1 ? 'analysis' : 'analyses'}.</>
                                ) : (
                                    <>Successfully updated <span className="font-semibold text-green-600 dark:text-green-400">{updateCount}</span> {getItemLabel()}{updateCount === 1 ? '' : 's'}.</>
                                )}
                            </p>
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                The changes have been saved to the report.
                            </p>
                        </div>
                    )}
                </div>

                {/* Footer */}
                {stage === 'review' && promptType === 'category_summary' && currentCategories.length > 0 && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            Click "Generate New Summaries" to create AI summaries using your custom prompt
                        </p>
                    </div>
                )}

                {stage === 'review' && promptType === 'executive_summary' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            Click "Generate New Summary" to create an AI summary using your custom prompt
                        </p>
                    </div>
                )}

                {stage === 'review' && (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') && enrichmentArticles.length > 0 && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            Click "Generate New Values" to preview changes before applying
                        </p>
                    </div>
                )}

                {stage === 'compare' && (promptType === 'article_summary' || promptType === 'stance_analysis' || promptType === 'opinionated_summary' || promptType === 'salience_score' || promptType === 'highlight_blurb') && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <div className="flex items-center gap-3">
                            <span className="text-sm text-gray-500">{selectedEnrichmentIds.size} selected</span>
                            <button
                                onClick={handleApplySelected}
                                disabled={selectedEnrichmentIds.size === 0}
                                className="px-5 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                            >
                                <CheckIcon className="h-5 w-5" />
                                Apply Selected
                            </button>
                        </div>
                    </div>
                )}


                {stage === 'compare' && promptType === 'category_summary' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <button
                            onClick={handleApplySelected}
                            disabled={selectedCategoryIds.size === 0}
                            className="px-6 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                        >
                            <CheckIcon className="h-5 w-5" />
                            Apply {selectedCategoryIds.size} Selected
                        </button>
                    </div>
                )}

                {stage === 'compare' && promptType === 'executive_summary' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <button
                            onClick={handleApplySelected}
                            disabled={!executivePreview?.new || !!executivePreview?.error}
                            className="px-6 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                        >
                            <CheckIcon className="h-5 w-5" />
                            Apply New Summary
                        </button>
                    </div>
                )}

                {stage === 'success' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-center flex-shrink-0">
                        <button
                            onClick={onClose}
                            className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2"
                        >
                            <CheckIcon className="h-5 w-5" />
                            Close
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
