/**
 * Apply to Report Modal - Review current content and apply new AI-generated content
 *
 * Three prompt type families, each with the same flow:
 *   1. Article-level enrichments (article_summary, stance_analysis, opinionated_summary, salience_score, highlight_blurb)
 *      → Generic enrichment endpoints: /enrichments/{type}/current|preview|batch-update
 *   2. Category summary
 *      → Dedicated category endpoints
 *   3. Executive summary
 *      → Dedicated executive endpoint
 *
 * Flow: Loading → Review (show current) → Generating → Compare (side-by-side) → Saving → Success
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

type PromptType = 'article_summary' | 'category_summary' | 'executive_summary' | 'stance_analysis' | 'opinionated_summary' | 'salience_score' | 'highlight_blurb';

const ARTICLE_LEVEL_TYPES: PromptType[] = ['article_summary', 'stance_analysis', 'salience_score', 'opinionated_summary', 'highlight_blurb'];

const PROMPT_TYPE_TITLES: Record<PromptType, string> = {
    article_summary: 'Apply Article Summaries',
    stance_analysis: 'Apply Stance Analyses',
    opinionated_summary: 'Apply Opinionated Summaries',
    salience_score: 'Apply Salience Scores',
    highlight_blurb: 'Apply Highlight Blurbs',
    category_summary: 'Apply Category Summaries',
    executive_summary: 'Apply Executive Summary',
};

const PROMPT_TYPE_LABELS: Record<PromptType, string> = {
    article_summary: 'article summary',
    stance_analysis: 'stance analysis',
    opinionated_summary: 'opinionated summary',
    salience_score: 'salience score',
    highlight_blurb: 'highlight blurb',
    category_summary: 'category summary',
    executive_summary: 'executive summary',
};

interface ApplyToReportModalProps {
    isOpen: boolean;
    onClose: () => void;
    reportId: number;
    promptType: PromptType;
    prompt: PromptTemplate;
    llmConfig?: RegenerateSummariesLLMConfig;
}

type ModalStage = 'loading' | 'review' | 'generating' | 'compare' | 'saving' | 'success';

interface ExecutivePreview {
    current: string | null;
    new: string | null;
    error: string | null;
}

const isArticleLevel = (pt: PromptType) => ARTICLE_LEVEL_TYPES.includes(pt);

/** Format a value for display — handles text and structured JSON */
function formatValue(value: any): string {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    return JSON.stringify(value, null, 2);
}

export default function ApplyToReportModal({
    isOpen, onClose, reportId, promptType, prompt, llmConfig
}: ApplyToReportModalProps) {
    // Shared state
    const [stage, setStage] = useState<ModalStage>('loading');
    const [reportName, setReportName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [updateCount, setUpdateCount] = useState(0);

    // Article-level enrichment state (all 5 article-level types use this)
    const [enrichmentArticles, setEnrichmentArticles] = useState<EnrichmentArticleItem[]>([]);
    const [enrichmentPreviews, setEnrichmentPreviews] = useState<EnrichmentPreviewItem[]>([]);
    const [selectedEnrichmentIds, setSelectedEnrichmentIds] = useState<Set<number>>(new Set());

    // Category summary state
    const [currentCategories, setCurrentCategories] = useState<CurrentCategorySummaryItem[]>([]);
    const [categoryPreviews, setCategoryPreviews] = useState<CategorySummaryPreviewItem[]>([]);
    const [selectedCategoryIds, setSelectedCategoryIds] = useState<Set<string>>(new Set());

    // Executive summary state
    const [currentExecutiveSummary, setCurrentExecutiveSummary] = useState<string | null>(null);
    const [executivePreview, setExecutivePreview] = useState<ExecutivePreview | null>(null);

    // ── Reset & fetch on open ──
    useEffect(() => {
        if (!isOpen) return;
        setStage('loading');
        setReportName('');
        setError(null);
        setUpdateCount(0);
        setEnrichmentArticles([]);
        setEnrichmentPreviews([]);
        setSelectedEnrichmentIds(new Set());
        setCurrentCategories([]);
        setCategoryPreviews([]);
        setSelectedCategoryIds(new Set());
        setCurrentExecutiveSummary(null);
        setExecutivePreview(null);

        if (isArticleLevel(promptType)) {
            fetchEnrichments();
        } else if (promptType === 'category_summary') {
            fetchCategories();
        } else if (promptType === 'executive_summary') {
            fetchExecutive();
        }
    }, [isOpen, reportId, promptType]);

    // ── Fetch functions ──
    const fetchEnrichments = async () => {
        try {
            const res = await getCurrentEnrichments(reportId, promptType as EnrichmentType);
            setReportName(res.report_name);
            setEnrichmentArticles(res.articles);
            setStage('review');
        } catch (err: any) {
            setError(err.message || 'Failed to load data');
            setStage('review');
        }
    };

    const fetchCategories = async () => {
        try {
            const res = await getCurrentCategorySummaries(reportId);
            setReportName(res.report_name);
            setCurrentCategories(res.categories);
            setStage('review');
        } catch (err: any) {
            setError(err.message || 'Failed to load categories');
            setStage('review');
        }
    };

    const fetchExecutive = async () => {
        try {
            const res = await getCurrentExecutiveSummary(reportId);
            setReportName(res.report_name);
            setCurrentExecutiveSummary(res.current_summary);
            setStage('review');
        } catch (err: any) {
            setError(err.message || 'Failed to load executive summary');
            setStage('review');
        }
    };

    // ── Generate preview ──
    const handleGeneratePreview = async () => {
        setStage('generating');
        setError(null);
        try {
            const body = { prompt, llm_config: llmConfig };

            if (isArticleLevel(promptType)) {
                const res = await previewEnrichments(reportId, promptType as EnrichmentType, body);
                setEnrichmentPreviews(res.previews);
                setSelectedEnrichmentIds(new Set(res.previews.filter(p => p.new_value != null && !p.error).map(p => p.article_id)));
                setStage('compare');
            } else if (promptType === 'category_summary') {
                const res = await previewCategorySummaries(reportId, body);
                setReportName(res.report_name);
                setCategoryPreviews(res.previews);
                setSelectedCategoryIds(new Set(res.previews.filter(p => p.new_summary && !p.error).map(p => p.category_id)));
                setStage('compare');
            } else if (promptType === 'executive_summary') {
                const res = await previewExecutiveSummary(reportId, body);
                setReportName(res.report_name);
                setExecutivePreview({ current: res.current_summary, new: res.new_summary, error: res.error });
                setStage('compare');
            }
        } catch (err: any) {
            setError(err.message || 'Failed to generate preview');
            setStage('review');
        }
    };

    // ── Apply selected ──
    const handleApplySelected = async () => {
        setStage('saving');
        setError(null);
        try {
            if (isArticleLevel(promptType)) {
                if (selectedEnrichmentIds.size === 0) {
                    showErrorToast(new Error('No items selected'), 'Please select at least one item');
                    setStage('compare');
                    return;
                }
                const updates = enrichmentPreviews
                    .filter(p => selectedEnrichmentIds.has(p.article_id) && p.new_value != null)
                    .map(p => ({ article_id: p.article_id, value: p.new_value }));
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
                    .map(p => ({ category_id: p.category_id, summary: p.new_summary! }));
                const result = await saveCategorySummaries(reportId, { updates });
                setUpdateCount(result.updated_count);
            } else if (promptType === 'executive_summary') {
                if (!executivePreview?.new) {
                    showErrorToast(new Error('No summary generated'), 'Generate first');
                    setStage('compare');
                    return;
                }
                await saveExecutiveSummary(reportId, { summary: executivePreview.new });
                setUpdateCount(1);
            }
            setStage('success');
        } catch (err: any) {
            setError(err.message || 'Failed to apply changes');
            setStage('compare');
        }
    };

    // ── Helpers ──
    const toggleCategorySelection = (id: string) => {
        setSelectedCategoryIds(prev => {
            const next = new Set(prev);
            next.has(id) ? next.delete(id) : next.add(id);
            return next;
        });
    };

    const itemCount = isArticleLevel(promptType) ? enrichmentArticles.length
        : promptType === 'category_summary' ? currentCategories.length : 1;

    const selectedCount = isArticleLevel(promptType) ? selectedEnrichmentIds.size
        : promptType === 'category_summary' ? selectedCategoryIds.size : 1;

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl w-[calc(100vw-4rem)] max-w-[1400px] h-[calc(100vh-4rem)] flex flex-col">
                {/* ── Header ── */}
                <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                    <div className="flex items-center gap-3">
                        <SparklesIcon className="h-6 w-6 text-purple-500" />
                        <div>
                            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                                {PROMPT_TYPE_TITLES[promptType]}
                            </h3>
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {reportName || `Report #${reportId}`}
                            </p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
                        <XMarkIcon className="h-5 w-5 text-gray-500" />
                    </button>
                </div>

                {/* ── Content ── */}
                <div className="flex-1 overflow-y-auto p-6">

                    {/* Loading */}
                    {stage === 'loading' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-blue-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Loading...</h4>
                            <p className="text-gray-600 dark:text-gray-400">Fetching current data from the report.</p>
                        </div>
                    )}

                    {/* ── Review: Article-level enrichments ── */}
                    {stage === 'review' && isArticleLevel(promptType) && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <span className="font-medium text-gray-900 dark:text-white">{enrichmentArticles.length}</span> articles
                                    {' \u2014 '}
                                    <span className="font-medium">{enrichmentArticles.filter(a => a.current_value != null).length}</span> with existing values
                                </span>
                                <button onClick={handleGeneratePreview} disabled={enrichmentArticles.length === 0}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2">
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Values
                                </button>
                            </div>
                            {error && <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">{error}</div>}
                            <div className="space-y-3">
                                {enrichmentArticles.map(article => (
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
                                                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{formatValue(article.current_value)}</p>
                                            ) : (
                                                <p className="text-sm text-gray-400 dark:text-gray-500 italic">No value yet</p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* ── Review: Category summary ── */}
                    {stage === 'review' && promptType === 'category_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <span className="font-medium text-gray-900 dark:text-white">{currentCategories.length}</span> categories
                                    {' \u2014 '}
                                    <DocumentTextIcon className="h-4 w-4 inline mr-1" />
                                    {currentCategories.filter(c => c.current_summary).length} with summaries
                                </span>
                                <button onClick={handleGeneratePreview} disabled={currentCategories.length === 0}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2">
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Summaries
                                </button>
                            </div>
                            {error && <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">{error}</div>}
                            <div className="space-y-3">
                                {currentCategories.map(cat => (
                                    <div key={cat.category_id} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                        <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800">
                                            <p className="font-medium text-gray-900 dark:text-white">{cat.category_name}</p>
                                        </div>
                                        <div className="p-4">
                                            {cat.current_summary ? (
                                                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{cat.current_summary}</p>
                                            ) : (
                                                <p className="text-sm text-gray-400 dark:text-gray-500 italic">No summary yet</p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* ── Review: Executive summary ── */}
                    {stage === 'review' && promptType === 'executive_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <DocumentTextIcon className="h-4 w-4 inline mr-1" />
                                    {currentExecutiveSummary ? 'Has executive summary' : 'No executive summary'}
                                </span>
                                <button onClick={handleGeneratePreview}
                                    className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors flex items-center gap-2">
                                    <SparklesIcon className="h-5 w-5" />
                                    Generate New Summary
                                </button>
                            </div>
                            {error && <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm">{error}</div>}
                            <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                                {currentExecutiveSummary ? (
                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{currentExecutiveSummary}</p>
                                ) : (
                                    <p className="text-sm text-gray-400 dark:text-gray-500 italic">No executive summary yet</p>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── Generating ── */}
                    {stage === 'generating' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-purple-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Generating...</h4>
                            <p className="text-gray-600 dark:text-gray-400">Processing {itemCount} {PROMPT_TYPE_LABELS[promptType]}{itemCount !== 1 ? 's' : ''}. This may take a moment.</p>
                        </div>
                    )}

                    {/* ── Compare: Article-level enrichments ── */}
                    {stage === 'compare' && isArticleLevel(promptType) && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <span className="font-medium text-gray-900 dark:text-white">{enrichmentPreviews.filter(p => p.new_value != null).length}</span> of {enrichmentPreviews.length} generated
                                </span>
                                <button onClick={() => {
                                    const all = new Set(enrichmentPreviews.filter(p => p.new_value != null).map(p => p.article_id));
                                    setSelectedEnrichmentIds(prev => prev.size === all.size ? new Set() : all);
                                }} className="text-xs text-purple-600 dark:text-purple-400 hover:underline">
                                    {selectedEnrichmentIds.size === enrichmentPreviews.filter(p => p.new_value != null).length ? 'Deselect All' : 'Select All'}
                                </button>
                            </div>
                            <div className="space-y-3">
                                {enrichmentPreviews.map(preview => (
                                    <div key={preview.article_id} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                                        <div className={`px-4 py-3 flex items-center justify-between cursor-pointer ${selectedEnrichmentIds.has(preview.article_id) ? 'bg-purple-50 dark:bg-purple-900/20' : 'bg-gray-50 dark:bg-gray-800'}`}
                                            onClick={() => {
                                                if (preview.new_value == null) return;
                                                setSelectedEnrichmentIds(prev => {
                                                    const next = new Set(prev);
                                                    next.has(preview.article_id) ? next.delete(preview.article_id) : next.add(preview.article_id);
                                                    return next;
                                                });
                                            }}>
                                            <div className="flex items-center gap-3 flex-1 min-w-0">
                                                {preview.new_value != null ? (
                                                    selectedEnrichmentIds.has(preview.article_id)
                                                        ? <CheckCircleIcon className="h-5 w-5 text-purple-600 flex-shrink-0" />
                                                        : <MinusCircleIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
                                                ) : <ExclamationTriangleIcon className="h-5 w-5 text-red-400 flex-shrink-0" />}
                                                <div className="min-w-0">
                                                    <p className="font-medium text-gray-900 dark:text-white text-sm truncate">{preview.title}</p>
                                                    {preview.pmid && <span className="text-xs text-gray-500">PMID: {preview.pmid}</span>}
                                                </div>
                                            </div>
                                        </div>
                                        {preview.error ? (
                                            <div className="p-3 bg-red-50 dark:bg-red-900/10 text-red-600 dark:text-red-400 text-xs">{preview.error}</div>
                                        ) : preview.new_value != null && (
                                            <div className="grid grid-cols-2 divide-x divide-gray-200 dark:divide-gray-700">
                                                <div className="p-4">
                                                    <h5 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Current</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {preview.current_value != null ? formatValue(preview.current_value) : <span className="italic text-gray-400">None</span>}
                                                    </p>
                                                </div>
                                                <div className="p-4 bg-green-50/50 dark:bg-green-900/10">
                                                    <h5 className="text-xs font-medium text-green-600 dark:text-green-400 uppercase tracking-wide mb-2">New</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{formatValue(preview.new_value)}</p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* ── Compare: Category summary ── */}
                    {stage === 'compare' && promptType === 'category_summary' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-gray-700">
                                <span className="text-sm text-gray-600 dark:text-gray-400">
                                    <span className="font-medium text-gray-900 dark:text-white">{categoryPreviews.filter(p => p.new_summary && !p.error).length}</span> of {categoryPreviews.length} generated
                                </span>
                                <button onClick={() => {
                                    const all = new Set(categoryPreviews.filter(p => p.new_summary && !p.error).map(p => p.category_id));
                                    setSelectedCategoryIds(prev => prev.size === all.size ? new Set() : all);
                                }} className="text-xs text-purple-600 dark:text-purple-400 hover:underline">
                                    {selectedCategoryIds.size === categoryPreviews.filter(p => p.new_summary && !p.error).length ? 'Deselect All' : 'Select All'}
                                </button>
                            </div>
                            <div className="space-y-4">
                                {categoryPreviews.map(preview => (
                                    <div key={preview.category_id} className={`border rounded-lg overflow-hidden ${selectedCategoryIds.has(preview.category_id) ? 'border-purple-500 dark:border-purple-400' : 'border-gray-200 dark:border-gray-700'}`}>
                                        <div className={`px-4 py-3 flex items-center gap-3 cursor-pointer ${selectedCategoryIds.has(preview.category_id) ? 'bg-purple-50 dark:bg-purple-900/20' : 'bg-gray-50 dark:bg-gray-800'}`}
                                            onClick={() => preview.new_summary && !preview.error && toggleCategorySelection(preview.category_id)}>
                                            {preview.new_summary && !preview.error ? (
                                                selectedCategoryIds.has(preview.category_id)
                                                    ? <CheckCircleIcon className="h-5 w-5 text-purple-600 flex-shrink-0" />
                                                    : <MinusCircleIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
                                            ) : <ExclamationTriangleIcon className="h-5 w-5 text-red-400 flex-shrink-0" />}
                                            <p className="font-medium text-gray-900 dark:text-white">{preview.category_name}</p>
                                        </div>
                                        {preview.error && <div className="px-4 py-2 bg-red-50 dark:bg-red-900/10 text-sm text-red-700 dark:text-red-300">{preview.error}</div>}
                                        {!preview.error && preview.new_summary && (
                                            <div className="grid grid-cols-2 divide-x divide-gray-200 dark:divide-gray-700">
                                                <div className="p-4">
                                                    <h5 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Current</h5>
                                                    <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                                        {preview.current_summary || <span className="italic text-gray-400">None</span>}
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

                    {/* ── Compare: Executive summary ── */}
                    {stage === 'compare' && promptType === 'executive_summary' && executivePreview && (
                        <div className="space-y-4">
                            {executivePreview.error ? (
                                <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg">
                                    <p className="font-medium">Error: {executivePreview.error}</p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 gap-6">
                                    <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                                        <h5 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Current</h5>
                                        <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                            {executivePreview.current || <span className="italic text-gray-400">None</span>}
                                        </p>
                                    </div>
                                    <div className="border border-green-300 dark:border-green-700 rounded-lg p-4 bg-green-50/50 dark:bg-green-900/10">
                                        <h5 className="text-xs font-medium text-green-600 dark:text-green-400 uppercase tracking-wide mb-2">New</h5>
                                        <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                                            {executivePreview.new || <span className="italic text-gray-400">Failed to generate</span>}
                                        </p>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* ── Saving ── */}
                    {stage === 'saving' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <ArrowPathIcon className="h-16 w-16 text-purple-500 mx-auto mb-4 animate-spin" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Applying Changes...</h4>
                            <p className="text-gray-600 dark:text-gray-400">Saving {selectedCount} {PROMPT_TYPE_LABELS[promptType]}{selectedCount !== 1 ? 's' : ''}.</p>
                        </div>
                    )}

                    {/* ── Success ── */}
                    {stage === 'success' && (
                        <div className="max-w-xl mx-auto text-center py-12">
                            <CheckCircleIcon className="h-16 w-16 text-green-500 mx-auto mb-4" />
                            <h4 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Update Complete</h4>
                            <p className="text-gray-600 dark:text-gray-400">
                                Updated <span className="font-semibold text-green-600 dark:text-green-400">{updateCount}</span> {PROMPT_TYPE_LABELS[promptType]}{updateCount !== 1 ? 's' : ''}.
                            </p>
                        </div>
                    )}
                </div>

                {/* ── Footer ── */}
                {stage === 'review' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">Cancel</button>
                        <p className="text-sm text-gray-500 dark:text-gray-400">Click Generate to preview changes before applying</p>
                    </div>
                )}

                {stage === 'compare' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                        <button onClick={onClose} className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">Cancel</button>
                        <div className="flex items-center gap-3">
                            {promptType !== 'executive_summary' && <span className="text-sm text-gray-500">{selectedCount} selected</span>}
                            <button onClick={handleApplySelected}
                                disabled={promptType === 'executive_summary' ? !executivePreview?.new || !!executivePreview?.error : selectedCount === 0}
                                className="px-5 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2">
                                <CheckIcon className="h-5 w-5" />
                                {promptType === 'executive_summary' ? 'Apply New Summary' : `Apply ${selectedCount} Selected`}
                            </button>
                        </div>
                    </div>
                )}

                {stage === 'success' && (
                    <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-center flex-shrink-0">
                        <button onClick={onClose} className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2">
                            <CheckIcon className="h-5 w-5" />
                            Close
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
