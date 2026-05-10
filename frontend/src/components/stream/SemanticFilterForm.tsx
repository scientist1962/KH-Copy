/**
 * SemanticFilterForm
 *
 * Edits the semantic filter for each broad-search query.
 * Behavior is unchanged: filters remain per-query (`retrieval_config.broad_search.queries[i].semantic_filter`).
 * The UX is consolidated to match the synthesize-style prompt editors:
 * a query selector at the top, a slug reference panel on the side, and the
 * criteria + threshold + enabled controls in the main panel.
 */

import { useEffect, useMemo, useState } from 'react';
import { ClipboardDocumentIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, ChevronUpIcon, BeakerIcon, ArrowsPointingOutIcon, ArrowsPointingInIcon, TrashIcon, DocumentTextIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { RetrievalConfig, SemanticFilter, ResearchStream, Report, ModelInfo, ModelConfig, DEFAULT_MODEL_CONFIG } from '../../types';
import { promptTestingApi, SlugInfo } from '../../lib/api/promptTestingApi';
import { retrievalTestingApi, FilterResultItem } from '../../lib/api/retrievalTestingApi';
import { reportApi } from '../../lib/api/reportApi';
import { llmApi } from '../../lib/api/llmApi';
import { getPipelineAnalytics, type WipArticleAnalytics } from '../../lib/api/curationApi';
import { copyToClipboard } from '../../lib/utils/clipboard';
import { useResearchStream } from '../../context/ResearchStreamContext';

interface Props {
    retrievalConfig: RetrievalConfig;
    onChange: (next: RetrievalConfig) => void;
    canModify: boolean;
    streamId?: number;
    stream?: ResearchStream | null;
}

interface CompareRow {
    article_id: string;
    title: string;
    pmid: string | null;
    original_passed: boolean | null;
    original_score: number | null;
    original_reason: string | null;
    new_result: FilterResultItem | null;
}

interface FilterTestRun {
    id: number;
    timestamp: Date;
    articleId: number;
    articleTitle: string;
    articlePmid: string | null;
    prompt: { system_prompt: string; user_prompt_template: string };
    rendered_system_prompt: string;
    rendered_user_prompt: string;
    new: { passed: boolean; score: number; reasoning: string };
    original: { passed: boolean | null; score: number | null; reasoning: string | null };
}

const PROMPT_TYPE = 'semantic_filter';

// Matches the legacy hardcoded scaffold in pipeline_service._apply_semantic_filter.
// Shown as the default value when a filter has no override saved.
const DEFAULT_USER_PROMPT_TEMPLATE = `## Article
Title: {article.title}
Abstract: {article.abstract}
AI Summary: {article.summary}
Journal: {article.journal}
Authors: {article.authors}`;

export default function SemanticFilterForm({ retrievalConfig, onChange, canModify, streamId, stream }: Props) {
    const queries = retrievalConfig.broad_search?.queries ?? [];
    const { availableSources, loadAvailableSources } = useResearchStream();

    useEffect(() => {
        if (availableSources.length === 0) {
            loadAvailableSources();
        }
    }, [availableSources.length, loadAvailableSources]);

    const sourceName = (sourceId: number): string => {
        const s = availableSources.find(x => x.source_id === sourceId);
        return s?.name ?? `Source ${sourceId}`;
    };

    const [selectedQueryId, setSelectedQueryId] = useState<string | null>(
        queries[0]?.query_id ?? null
    );
    const [availableSlugs, setAvailableSlugs] = useState<SlugInfo[]>([]);
    const [slugsCollapsed, setSlugsCollapsed] = useState(false);
    const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

    // Test panel state
    const [testPanelOpen, setTestPanelOpen] = useState(false);
    const [reports, setReports] = useState<Report[]>([]);
    const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
    const [wipForQuery, setWipForQuery] = useState<WipArticleAnalytics[]>([]);
    const [loadingWip, setLoadingWip] = useState(false);
    const [selectedWipId, setSelectedWipId] = useState<number | null>(null);
    const [testing, setTesting] = useState(false);
    const [testError, setTestError] = useState<string | null>(null);

    // History of single-article test runs, keyed by query_id so switching queries preserves per-query history
    const [historyByQuery, setHistoryByQuery] = useState<Record<string, FilterTestRun[]>>({});
    const [historyIndexByQuery, setHistoryIndexByQuery] = useState<Record<string, number>>({});
    const [nextRunId, setNextRunId] = useState(1);

    // Maximize toggle — fills the viewport like synthesize's editor does
    const [isMaximized, setIsMaximized] = useState(false);

    // Right-side results pane mode — same pattern as synthesize editor
    const [resultsPaneMode, setResultsPaneMode] = useState<'collapsed' | 'side' | 'full'>('collapsed');

    // Model selector state — mirrors the synthesize/categorize forms.
    // When useStreamModel is true, the test runs with the stream's saved
    // semantic-filter config; otherwise it runs with customModelConfig.
    const [useStreamModel, setUseStreamModel] = useState(true);
    const [customModelConfig, setCustomModelConfig] = useState<ModelConfig>({ ...DEFAULT_MODEL_CONFIG });
    const [availableModels, setAvailableModels] = useState<ModelInfo[]>([]);

    // Bulk-test modal state ("Test on entire report")
    const [bulkModalOpen, setBulkModalOpen] = useState(false);
    const [bulkRunning, setBulkRunning] = useState(false);
    const [bulkRows, setBulkRows] = useState<CompareRow[]>([]);
    const [bulkSummary, setBulkSummary] = useState<string | null>(null);
    const [bulkError, setBulkError] = useState<string | null>(null);

    // Load recent reports for the stream when test panel opens
    useEffect(() => {
        if (!testPanelOpen || !streamId || reports.length > 0) return;
        reportApi.getReportsForStream(streamId)
            .then(setReports)
            .catch(err => console.error('Failed to load reports for filter test:', err));
    }, [testPanelOpen, streamId, reports.length]);

    // Auto-select most recent report once loaded
    useEffect(() => {
        if (reports.length > 0 && selectedReportId === null) {
            setSelectedReportId(reports[0].report_id);
        }
    }, [reports, selectedReportId]);

    // When report or selected query changes, eagerly load the WIP article list
    // so the user can pick one to test individually
    useEffect(() => {
        if (!testPanelOpen || !selectedReportId || !selectedQueryId) {
            setWipForQuery([]);
            return;
        }
        setLoadingWip(true);
        getPipelineAnalytics(selectedReportId)
            .then(analytics => {
                const filtered = analytics.wip_articles.filter(
                    w => w.retrieval_group_id === selectedQueryId
                );
                setWipForQuery(filtered);
                // Default to first article — user must pick one to run a test
                setSelectedWipId(filtered[0]?.id ?? null);
                setTestError(null);
            })
            .catch(err => {
                console.error('Failed to load WIP articles for test:', err);
                setWipForQuery([]);
                setTestError('Failed to load WIP articles for this report.');
            })
            .finally(() => setLoadingWip(false));
    }, [testPanelOpen, selectedReportId, selectedQueryId]);

    // Fetch slug definitions on mount
    useEffect(() => {
        promptTestingApi.getDefaults()
            .then(res => {
                setAvailableSlugs(res.available_slugs[PROMPT_TYPE] ?? []);
            })
            .catch(err => {
                console.error('Failed to load semantic filter slugs:', err);
            });
    }, []);

    // Fetch available models for the custom-model picker
    useEffect(() => {
        llmApi.getModels()
            .then(res => setAvailableModels(res.models))
            .catch(err => console.error('Failed to fetch models:', err));
    }, []);

    // The LLM config the next test should use. Stream config when the
    // checkbox is on; custom config otherwise.
    const effectiveLLMConfig = (): ModelConfig | undefined => {
        if (useStreamModel) {
            return stream?.llm_config?.semantic_filter ?? undefined;
        }
        return customModelConfig;
    };

    // Keep the selected query valid as queries change
    useEffect(() => {
        if (queries.length === 0) {
            if (selectedQueryId !== null) setSelectedQueryId(null);
            return;
        }
        if (!selectedQueryId || !queries.some(q => q.query_id === selectedQueryId)) {
            setSelectedQueryId(queries[0].query_id);
        }
    }, [queries, selectedQueryId]);

    const selectedQuery = useMemo(
        () => queries.find(q => q.query_id === selectedQueryId) ?? null,
        [queries, selectedQueryId]
    );

    const updateSelectedFilter = (next: Partial<SemanticFilter>) => {
        if (!selectedQuery) return;
        const existingBroadSearch = retrievalConfig.broad_search;
        if (!existingBroadSearch) return;
        const updatedQueries = queries.map(q =>
            q.query_id === selectedQuery.query_id
                ? { ...q, semantic_filter: { ...q.semantic_filter, ...next } }
                : q
        );
        onChange({
            ...retrievalConfig,
            broad_search: {
                ...existingBroadSearch,
                queries: updatedQueries,
            },
        });
    };

    // Update one field of the nested prompt while preserving the other
    const updatePromptField = (field: 'system_prompt' | 'user_prompt_template', value: string) => {
        if (!selectedQuery) return;
        updateSelectedFilter({
            prompt: {
                ...selectedQuery.semantic_filter.prompt,
                [field]: value,
            },
        });
    };

    const handleCopySlug = async (slug: string) => {
        const ok = await copyToClipboard(slug);
        if (ok) {
            setCopiedSlug(slug);
            setTimeout(() => setCopiedSlug(null), 1200);
        }
    };

    // Helper: convert one WIP record to the canonical-article shape the testFilter endpoint expects
    const wipToCanonical = (w: WipArticleAnalytics) => ({
        id: String(w.id),
        source: 'pubmed' as const,
        title: w.title || '',
        abstract: w.abstract || '',
        authors: w.authors || [],
        journal: w.journal,
        pub_year: w.pub_year,
        pub_month: w.pub_month,
        pub_day: w.pub_day,
        pmid: w.pmid,
        doi: w.doi,
    });

    // Single-article test → push result into history
    const runTest = async () => {
        if (!selectedReportId || !selectedQuery || selectedWipId === null) return;
        const article = wipForQuery.find(w => w.id === selectedWipId);
        if (!article) {
            setTestError('Selected article not found in the loaded WIP list.');
            return;
        }

        setTesting(true);
        setTestError(null);
        try {
            const response = await retrievalTestingApi.testFilter({
                articles: [wipToCanonical(article)] as any,
                prompt: filter.prompt,
                threshold: filter.threshold,
                output_type: 'number',
                llm_config: effectiveLLMConfig(),
            });

            const r = response.results[0];
            if (!r) {
                setTestError('Server returned no result.');
                return;
            }

            const run: FilterTestRun = {
                id: nextRunId,
                timestamp: new Date(),
                articleId: article.id,
                articleTitle: article.title || '',
                articlePmid: article.pmid ?? null,
                prompt: { ...filter.prompt },
                rendered_system_prompt: response.rendered_system_prompt ?? filter.prompt.system_prompt,
                rendered_user_prompt: response.rendered_user_prompt ?? '',
                new: {
                    passed: r.passed,
                    score: r.score,
                    reasoning: r.reasoning,
                },
                original: {
                    passed: article.passed_semantic_filter,
                    score: article.filter_score,
                    reasoning: article.filter_score_reason,
                },
            };
            const qid = selectedQuery.query_id;
            const existing = historyByQuery[qid] ?? [];
            const next = [...existing, run];
            setHistoryByQuery(prev => ({ ...prev, [qid]: next }));
            setHistoryIndexByQuery(prev => ({ ...prev, [qid]: next.length - 1 }));
            setNextRunId(prev => prev + 1);
            // Auto-open results pane to side when a result arrives
            if (resultsPaneMode === 'collapsed') setResultsPaneMode('side');
        } catch (err: any) {
            console.error('Filter test failed:', err);
            setTestError(err?.response?.data?.detail || err?.message || 'Test failed');
        } finally {
            setTesting(false);
        }
    };

    // Bulk test — runs the current prompt against every WIP article for this query
    // and shows comparison rows in the bulk-test modal. Preview only; no DB writes.
    const runBulkTest = async () => {
        if (!selectedReportId || !selectedQuery) return;
        if (wipForQuery.length === 0) {
            setBulkError(
                `No WIP articles found for ${selectedQuery.query_id} in this report.`
            );
            return;
        }
        setBulkRunning(true);
        setBulkError(null);
        setBulkRows([]);
        setBulkSummary(null);
        try {
            const response = await retrievalTestingApi.testFilter({
                articles: wipForQuery.map(wipToCanonical) as any,
                prompt: filter.prompt,
                threshold: filter.threshold,
                output_type: 'number',
                llm_config: effectiveLLMConfig(),
            });

            const newByKey = new Map<string, FilterResultItem>();
            response.results.forEach(r => {
                const key = r.article.pmid || r.article.id;
                if (key) newByKey.set(String(key), r);
            });
            const rows: CompareRow[] = wipForQuery.map(w => {
                const key = w.pmid || String(w.id);
                return {
                    article_id: String(w.id),
                    title: w.title || '',
                    pmid: w.pmid ?? null,
                    original_passed: w.passed_semantic_filter,
                    original_score: w.filter_score,
                    original_reason: w.filter_score_reason,
                    new_result: newByKey.get(String(key)) ?? null,
                };
            });
            setBulkRows(rows);
            const changedCount = rows.filter(
                r => r.new_result && r.original_passed !== null
                    && r.new_result.passed !== r.original_passed
            ).length;
            setBulkSummary(
                `${response.passed}/${response.count} pass under new prompt (${changedCount} changed status).`
            );
        } catch (err: any) {
            console.error('Bulk filter test failed:', err);
            setBulkError(err?.response?.data?.detail || err?.message || 'Bulk test failed');
        } finally {
            setBulkRunning(false);
        }
    };

    // Restore the prompt of a past run into the form
    const restoreRunPrompt = (run: FilterTestRun) => {
        if (!selectedQuery) return;
        updateSelectedFilter({ prompt: { ...run.prompt } });
    };

    // Clear test history for the current query
    const clearHistory = () => {
        if (!selectedQueryId) return;
        setHistoryByQuery(prev => {
            const next = { ...prev };
            delete next[selectedQueryId];
            return next;
        });
        setHistoryIndexByQuery(prev => {
            const next = { ...prev };
            delete next[selectedQueryId];
            return next;
        });
    };

    if (queries.length === 0) {
        return (
            <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">
                No broad-search queries defined yet. Add queries in the Retrieval stage first;
                each query gets its own semantic filter here.
            </div>
        );
    }

    const filter = selectedQuery?.semantic_filter ?? { enabled: false, prompt: { system_prompt: '', user_prompt_template: '' }, threshold: 0.7 };

    // Current history entry for the active query
    const queryHistory = selectedQueryId ? (historyByQuery[selectedQueryId] ?? []) : [];
    const currentHistoryIndex = selectedQueryId
        ? (historyIndexByQuery[selectedQueryId] ?? -1)
        : -1;
    const currentRun: FilterTestRun | null =
        currentHistoryIndex >= 0 && currentHistoryIndex < queryHistory.length
            ? queryHistory[currentHistoryIndex]
            : null;
    const setCurrentHistoryIndex = (i: number) => {
        if (!selectedQueryId) return;
        setHistoryIndexByQuery(prev => ({ ...prev, [selectedQueryId]: i }));
    };

    const formatTimestamp = (d: Date) =>
        d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const wrapperClass = isMaximized
        ? "fixed inset-0 z-50 bg-white dark:bg-gray-900 p-6"
        : "h-full";

    return (
        <div className={`${wrapperClass} flex flex-col min-h-0`}>
            {/* Maximize toggle — top-right */}
            <div className="flex-shrink-0 flex justify-end mb-2">
                <button
                    type="button"
                    onClick={() => setIsMaximized(!isMaximized)}
                    className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
                    title={isMaximized ? 'Exit maximize' : 'Maximize'}
                >
                    {isMaximized ? (
                        <ArrowsPointingInIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                    ) : (
                        <ArrowsPointingOutIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                    )}
                </button>
            </div>

            <div className="flex flex-1 min-h-0 gap-4">
            {/* Slug reference pane */}
            {slugsCollapsed ? (
                <div className="flex-shrink-0 w-8 border border-gray-200 dark:border-gray-700 rounded-md bg-gray-50 dark:bg-gray-800/50 flex items-start justify-center pt-2">
                    <button
                        type="button"
                        onClick={() => setSlugsCollapsed(false)}
                        className="p-1 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                        title="Expand slugs"
                    >
                        <ChevronRightIcon className="h-4 w-4" />
                    </button>
                </div>
            ) : (
                <div className="flex-shrink-0 w-64 border border-gray-200 dark:border-gray-700 rounded-md bg-gray-50 dark:bg-gray-800/50 overflow-y-auto">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 dark:border-gray-700">
                        <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                            Available Slugs
                        </h4>
                        <button
                            type="button"
                            onClick={() => setSlugsCollapsed(true)}
                            className="p-0.5 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                            title="Collapse"
                        >
                            <ChevronLeftIcon className="h-4 w-4" />
                        </button>
                    </div>
                    <div className="p-2 space-y-1">
                        {availableSlugs.length === 0 && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 italic px-2 py-1">
                                Loading...
                            </p>
                        )}
                        {availableSlugs.map(slug => (
                            <button
                                key={slug.slug}
                                type="button"
                                onClick={() => handleCopySlug(slug.slug)}
                                className="w-full text-left px-2 py-1.5 rounded hover:bg-white dark:hover:bg-gray-700 group"
                            >
                                <div className="flex items-center justify-between">
                                    <code className="text-xs font-mono text-blue-700 dark:text-blue-300">
                                        {slug.slug}
                                    </code>
                                    {copiedSlug === slug.slug ? (
                                        <CheckIcon className="h-3.5 w-3.5 text-green-500" />
                                    ) : (
                                        <ClipboardDocumentIcon className="h-3.5 w-3.5 text-gray-400 opacity-0 group-hover:opacity-100" />
                                    )}
                                </div>
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-tight mt-0.5">
                                    {slug.description}
                                </p>
                            </button>
                        ))}
                    </div>
                    <div className="px-3 py-2 border-t border-gray-200 dark:border-gray-700 text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                        Click any slug to copy. Drop them into the <span className="font-medium text-gray-700 dark:text-gray-300">User prompt template</span> below
                        to control how each article is rendered to the model.
                    </div>

                    {/* Output Format — what the LLM returns per article */}
                    <div className="px-3 py-3 border-t border-gray-200 dark:border-gray-700">
                        <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">Output Format</span>
                        <div className="mt-2 space-y-1 font-mono text-[10px] text-gray-600 dark:text-gray-400">
                            <p><span className="text-gray-500">value:</span> 0.0 - 1.0</p>
                            <p><span className="text-gray-500">confidence:</span> 0.0 - 1.0</p>
                            <p><span className="text-gray-500">reasoning:</span> text</p>
                        </div>
                        <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                            Article passes when <span className="font-mono">value</span> ≥ threshold.
                        </p>
                    </div>
                </div>
            )}

            {/* Main editor */}
            <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-y-auto">
                {/* Query selector */}
                <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                        Filter for query
                    </label>
                    <select
                        value={selectedQueryId ?? ''}
                        onChange={(e) => setSelectedQueryId(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                    >
                        {queries.map((q, i) => (
                            <option key={q.query_id} value={q.query_id}>
                                Query {i + 1} — {sourceName(q.source_id)}
                            </option>
                        ))}
                    </select>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                        Each broad-search query has its own filter. Switch queries above to edit
                        the corresponding filter.
                    </p>
                </div>

                {/* Enabled toggle + threshold */}
                <div className="grid grid-cols-2 gap-4">
                    <div className="border border-gray-200 dark:border-gray-700 rounded-md p-3">
                        <label className="flex items-center justify-between gap-3">
                            <div>
                                <div className="text-sm font-medium text-gray-900 dark:text-white">
                                    Enabled
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400">
                                    When off, all retrieved articles pass through unfiltered.
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                disabled={!canModify}
                                checked={filter.enabled}
                                onChange={(e) => updateSelectedFilter({ enabled: e.target.checked })}
                                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                            />
                        </label>
                    </div>

                    <div className="border border-gray-200 dark:border-gray-700 rounded-md p-3">
                        <div className="flex items-center justify-between mb-1">
                            <div className="text-sm font-medium text-gray-900 dark:text-white">
                                Confidence threshold
                            </div>
                            <span className="text-sm font-mono text-gray-700 dark:text-gray-300">
                                {filter.threshold.toFixed(2)}
                            </span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            disabled={!canModify || !filter.enabled}
                            value={filter.threshold}
                            onChange={(e) => updateSelectedFilter({ threshold: parseFloat(e.target.value) })}
                            className="w-full"
                        />
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                            Articles scoring below this are excluded.
                        </div>
                    </div>
                </div>

                {/* System instruction */}
                <div className="flex flex-col">
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                        System instruction
                    </label>
                    <textarea
                        disabled={!canModify || !filter.enabled}
                        value={filter.prompt.system_prompt}
                        onChange={(e) => updatePromptField('system_prompt', e.target.value)}
                        placeholder="Describe what makes an article relevant. Be specific about what to include and exclude."
                        className="min-h-[180px] w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono leading-relaxed resize-y disabled:opacity-50"
                    />
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5">
                        The scoring criteria the LLM applies to every article (does not use slugs).
                    </p>
                </div>

                {/* User prompt template — where slugs go */}
                <div className="flex-1 min-h-0 flex flex-col">
                    <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                            User prompt template
                        </label>
                        {filter.prompt.user_prompt_template !== '' && (
                            <button
                                type="button"
                                disabled={!canModify}
                                onClick={() => updatePromptField('user_prompt_template', '')}
                                className="text-[11px] text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white underline"
                                title="Revert to the default scaffold (clear this override)"
                            >
                                Reset to default
                            </button>
                        )}
                    </div>
                    <textarea
                        disabled={!canModify || !filter.enabled}
                        value={filter.prompt.user_prompt_template}
                        onChange={(e) => updatePromptField('user_prompt_template', e.target.value)}
                        placeholder={DEFAULT_USER_PROMPT_TEMPLATE}
                        className="flex-1 min-h-[200px] w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono leading-relaxed resize-y disabled:opacity-50"
                    />
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5">
                        How each article is rendered to the model. Use slugs from the panel to embed
                        article fields. {filter.prompt.user_prompt_template === '' && (
                            <span className="italic">Empty — runtime uses the default scaffold (shown as placeholder).</span>
                        )}
                    </p>
                </div>

                {/* Test panel */}
                <div className="border border-gray-200 dark:border-gray-700 rounded-md">
                    <button
                        type="button"
                        onClick={() => setTestPanelOpen(o => !o)}
                        className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-800/50"
                    >
                        <div className="flex items-center gap-2">
                            <BeakerIcon className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                            <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                                Test against past articles
                            </span>
                            {queryHistory.length > 0 && (
                                <span className="text-[11px] text-gray-500 dark:text-gray-400 ml-2">
                                    — {queryHistory.length} run{queryHistory.length === 1 ? '' : 's'} this session
                                </span>
                            )}
                        </div>
                        {testPanelOpen
                            ? <ChevronUpIcon className="h-4 w-4 text-gray-500" />
                            : <ChevronDownIcon className="h-4 w-4 text-gray-500" />}
                    </button>

                    {testPanelOpen && (
                        <div className="px-4 pt-2 pb-4 border-t border-gray-200 dark:border-gray-700 space-y-3">
                            {/* Report + Article selectors + Run button */}
                            <div className="grid grid-cols-[1fr_2fr_auto] items-end gap-3">
                                <div>
                                    <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">
                                        Report
                                    </label>
                                    <select
                                        value={selectedReportId ?? ''}
                                        onChange={(e) => setSelectedReportId(e.target.value ? parseInt(e.target.value, 10) : null)}
                                        className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                                    >
                                        {reports.length === 0 && <option value="">No reports yet</option>}
                                        {reports.map(r => (
                                            <option key={r.report_id} value={r.report_id}>
                                                {r.report_name} — {new Date(r.report_date).toLocaleDateString()}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">
                                        Article (single)
                                    </label>
                                    <select
                                        value={selectedWipId == null ? '' : String(selectedWipId)}
                                        onChange={(e) => setSelectedWipId(e.target.value ? parseInt(e.target.value, 10) : null)}
                                        disabled={loadingWip || wipForQuery.length === 0}
                                        className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white disabled:opacity-50"
                                    >
                                        {loadingWip && <option value="">Loading articles…</option>}
                                        {!loadingWip && wipForQuery.length === 0 && <option value="">No articles</option>}
                                        {wipForQuery.map(w => {
                                            const status = w.passed_semantic_filter === true
                                                ? 'PASS'
                                                : w.passed_semantic_filter === false ? 'FAIL' : '—';
                                            const score = w.filter_score != null ? w.filter_score.toFixed(2) : '—';
                                            const title = (w.title || '(untitled)').slice(0, 80);
                                            return (
                                                <option key={w.id} value={w.id}>
                                                    [{status} {score}] {title}
                                                </option>
                                            );
                                        })}
                                    </select>
                                </div>
                                <button
                                    type="button"
                                    onClick={runTest}
                                    disabled={!selectedReportId || !selectedQuery || testing || !filter.prompt.system_prompt.trim() || selectedWipId === null}
                                    className="px-4 py-1.5 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {testing ? 'Running…' : 'Run test'}
                                </button>
                            </div>

                            {/* Model row — same shape as synthesize/categorize */}
                            <div className="flex items-center gap-3 flex-wrap">
                                <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                                    <input
                                        type="checkbox"
                                        checked={useStreamModel}
                                        onChange={(e) => setUseStreamModel(e.target.checked)}
                                        className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                                    />
                                    Use stream model
                                    {useStreamModel && (
                                        <span className="text-gray-400">
                                            ({stream?.llm_config?.semantic_filter?.model_id || 'default'})
                                        </span>
                                    )}
                                </label>
                                {!useStreamModel && (
                                    <div className="flex items-center gap-2 pl-3 border-l border-gray-300 dark:border-gray-600">
                                        <select
                                            value={customModelConfig.model_id}
                                            onChange={(e) => setCustomModelConfig(prev => ({ ...prev, model_id: e.target.value }))}
                                            className="px-2 py-1.5 text-sm text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800"
                                        >
                                            {availableModels.map(m => (
                                                <option key={m.model_id} value={m.model_id}>{m.display_name}</option>
                                            ))}
                                        </select>
                                        {availableModels.find(m => m.model_id === customModelConfig.model_id)?.supports_reasoning_effort ? (
                                            <select
                                                value={customModelConfig.reasoning_effort || 'medium'}
                                                onChange={(e) => setCustomModelConfig(prev => ({ ...prev, reasoning_effort: e.target.value as any, temperature: undefined }))}
                                                className="px-2 py-1.5 text-sm text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800"
                                                title="Reasoning Effort"
                                            >
                                                <option value="minimal">Minimal</option>
                                                <option value="low">Low</option>
                                                <option value="medium">Medium</option>
                                                <option value="high">High</option>
                                            </select>
                                        ) : (
                                            <input
                                                type="number"
                                                min="0"
                                                max="2"
                                                step="0.1"
                                                value={customModelConfig.temperature ?? 0}
                                                onChange={(e) => setCustomModelConfig(prev => ({ ...prev, temperature: parseFloat(e.target.value), reasoning_effort: undefined }))}
                                                className="w-16 px-2 py-1.5 text-sm text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800"
                                                title="Temperature"
                                            />
                                        )}
                                        <input
                                            type="number"
                                            min="1"
                                            max="16000"
                                            placeholder="Max tokens"
                                            value={customModelConfig.max_tokens || ''}
                                            onChange={(e) => setCustomModelConfig(prev => ({ ...prev, max_tokens: e.target.value ? parseInt(e.target.value, 10) : undefined }))}
                                            className="w-24 px-2 py-1.5 text-sm text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 placeholder:text-gray-400"
                                            title="Max Tokens"
                                        />
                                    </div>
                                )}
                            </div>

                            <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                Pick a single article to test the prompt against. Result appears below with rendered prompts, the LLM's
                                reasoning, and the score. From the result you can also test the prompt against the entire report.
                            </p>

                            {testError && (
                                <div className="text-xs text-red-600 dark:text-red-400 px-3 py-2 bg-red-50 dark:bg-red-900/20 rounded">
                                    {testError}
                                </div>
                            )}

                            {currentRun && resultsPaneMode === 'collapsed' && (
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 italic">
                                    Last run: {formatTimestamp(currentRun.timestamp)} — open the results pane on the right to view.
                                </p>
                            )}
                        </div>
                    )}
                </div>

                {/* Bulk-test modal — replays the prompt against every WIP article for this query */}
                {bulkModalOpen && (
                    <BulkTestModal
                        articleCount={wipForQuery.length}
                        running={bulkRunning}
                        rows={bulkRows}
                        summary={bulkSummary}
                        error={bulkError}
                        onRun={runBulkTest}
                        onClose={() => setBulkModalOpen(false)}
                    />
                )}

            </div>

            {/* Right: Results pane — three modes (collapsed / side / full) — mirrors synthesize editor */}
            {resultsPaneMode === 'collapsed' ? (
                <div className="flex items-start">
                    <button
                        type="button"
                        onClick={() => setResultsPaneMode('side')}
                        className="flex items-center justify-center w-8 h-12 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 rounded-l-lg border border-gray-300 dark:border-gray-600 transition-colors"
                        title="Expand results pane"
                    >
                        <ChevronLeftIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                    </button>
                </div>
            ) : resultsPaneMode === 'side' ? (
                <div className={`${isMaximized ? 'w-[700px]' : 'w-96'} flex-shrink-0 flex flex-col min-h-0`}>
                    <div className="bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 flex-1 flex flex-col min-h-0">
                        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <DocumentTextIcon className="h-4 w-4 text-green-500" />
                                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                                    Test Results
                                </span>
                                {queryHistory.length > 0 && (
                                    <div className="flex items-center gap-1 ml-2 pl-2 border-l border-gray-300 dark:border-gray-600">
                                        <button
                                            type="button"
                                            onClick={() => setCurrentHistoryIndex(Math.max(0, currentHistoryIndex - 1))}
                                            disabled={currentHistoryIndex <= 0}
                                            className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                            title="Previous run"
                                        >
                                            <ChevronLeftIcon className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                                        </button>
                                        <span className="text-xs text-gray-500 dark:text-gray-400 min-w-[3rem] text-center">
                                            {currentHistoryIndex + 1} / {queryHistory.length}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setCurrentHistoryIndex(Math.min(queryHistory.length - 1, currentHistoryIndex + 1))}
                                            disabled={currentHistoryIndex >= queryHistory.length - 1}
                                            className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                            title="Next run"
                                        >
                                            <ChevronRightIcon className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                                        </button>
                                    </div>
                                )}
                            </div>
                            <div className="flex items-center gap-1">
                                {queryHistory.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={clearHistory}
                                        className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded transition-colors"
                                        title="Clear results"
                                    >
                                        <TrashIcon className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setResultsPaneMode('full')}
                                    className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded transition-colors"
                                    title="Expand to full screen"
                                >
                                    <ArrowsPointingOutIcon className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setResultsPaneMode('collapsed')}
                                    className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded transition-colors"
                                    title="Collapse results pane"
                                >
                                    <ChevronRightIcon className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                                </button>
                            </div>
                        </div>
                        <div className="p-3 flex-1 overflow-y-auto">
                            {currentRun ? (
                                <ResultPanel
                                    run={currentRun}
                                    threshold={filter.threshold}
                                    onRestorePrompt={() => restoreRunPrompt(currentRun)}
                                    onTestEntireReport={() => setBulkModalOpen(true)}
                                    isLatest={currentHistoryIndex === queryHistory.length - 1}
                                />
                            ) : (
                                <p className="text-xs text-gray-500 dark:text-gray-400 italic px-2 py-4 text-center">
                                    No test runs yet. Pick an article in the test panel and click <span className="font-medium">Run test</span> to see the prompt's score and reasoning here.
                                </p>
                            )}
                        </div>
                    </div>
                </div>
            ) : null}
            </div>

            {/* Full Screen Modal */}
            {resultsPaneMode === 'full' && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl w-full max-w-7xl max-h-[90vh] flex flex-col">
                        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between flex-shrink-0">
                            <div className="flex items-center gap-3">
                                <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                                    <DocumentTextIcon className="h-5 w-5 text-green-500" />
                                    Test Results
                                    <span className="text-sm font-normal text-gray-500 dark:text-gray-400">
                                        (Semantic Filter)
                                    </span>
                                </h3>
                                {queryHistory.length > 0 && (
                                    <div className="flex items-center gap-1 ml-2 pl-3 border-l border-gray-300 dark:border-gray-600">
                                        <button
                                            type="button"
                                            onClick={() => setCurrentHistoryIndex(Math.max(0, currentHistoryIndex - 1))}
                                            disabled={currentHistoryIndex <= 0}
                                            className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                            title="Previous run"
                                        >
                                            <ChevronLeftIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                                        </button>
                                        <span className="text-sm text-gray-500 dark:text-gray-400 min-w-[4rem] text-center">
                                            {currentHistoryIndex + 1} / {queryHistory.length}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setCurrentHistoryIndex(Math.min(queryHistory.length - 1, currentHistoryIndex + 1))}
                                            disabled={currentHistoryIndex >= queryHistory.length - 1}
                                            className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                            title="Next run"
                                        >
                                            <ChevronRightIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                                        </button>
                                    </div>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                {queryHistory.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={clearHistory}
                                        className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors"
                                        title="Clear results"
                                    >
                                        <TrashIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setResultsPaneMode('side')}
                                    className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors"
                                    title="Minimize to side panel"
                                >
                                    <ArrowsPointingInIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setResultsPaneMode('collapsed')}
                                    className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors"
                                    title="Close"
                                >
                                    <XMarkIcon className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                                </button>
                            </div>
                        </div>
                        <div className="p-6 overflow-y-auto flex-1">
                            {currentRun ? (
                                <ResultPanel
                                    run={currentRun}
                                    threshold={filter.threshold}
                                    onRestorePrompt={() => restoreRunPrompt(currentRun)}
                                    onTestEntireReport={() => setBulkModalOpen(true)}
                                    isLatest={currentHistoryIndex === queryHistory.length - 1}
                                />
                            ) : (
                                <p className="text-sm text-gray-500 dark:text-gray-400 italic text-center py-12">
                                    No test runs yet. Pick an article in the test panel and click <span className="font-medium">Run test</span> to see the prompt's score and reasoning here.
                                </p>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function Badge({ passed }: { passed: boolean | null }) {
    if (passed === null) return <span className="text-gray-400 text-[11px]">—</span>;
    return passed
        ? <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 rounded">PASS</span>
        : <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 rounded">FAIL</span>;
}

interface ResultPanelProps {
    run: FilterTestRun;
    threshold: number;
    onRestorePrompt: () => void;
    onTestEntireReport: () => void;
    isLatest: boolean;
}

function ResultPanel({
    run, threshold, onRestorePrompt, onTestEntireReport, isLatest,
}: ResultPanelProps) {
    const changed = run.original.passed !== null && run.new.passed !== run.original.passed;

    return (
        <div className="border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-900">
            {/* Historical-run banner with Restore prompt action */}
            {!isLatest && (
                <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-gray-200 dark:border-gray-700 bg-amber-50 dark:bg-amber-900/20">
                    <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                        Viewing a historical run
                    </span>
                    <button
                        type="button"
                        onClick={onRestorePrompt}
                        className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                        title="Restore the prompt from this run into the editor"
                    >
                        Restore prompt
                    </button>
                </div>
            )}

            {/* Article + scores summary */}
            <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">Tested article</div>
                <div className="text-sm text-gray-900 dark:text-gray-100 mb-2">
                    {run.articleTitle || '(no title)'}
                    {run.articlePmid && (
                        <span className="ml-2 text-[11px] text-gray-500">PMID {run.articlePmid}</span>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-3 mt-2">
                    <div className="border border-gray-200 dark:border-gray-700 rounded p-2 bg-gray-50 dark:bg-gray-800/40">
                        <div className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1">Original</div>
                        <div className="flex items-center gap-2">
                            <Badge passed={run.original.passed} />
                            <span className="text-sm font-mono text-gray-700 dark:text-gray-300">
                                {run.original.score?.toFixed(2) ?? '—'}
                            </span>
                        </div>
                    </div>
                    <div className={`border rounded p-2 ${changed ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/10' : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40'}`}>
                        <div className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1">
                            New {changed && <span className="font-bold">(status changed)</span>}
                        </div>
                        <div className="flex items-center gap-2">
                            <Badge passed={run.new.passed} />
                            <span className="text-sm font-mono text-gray-700 dark:text-gray-300">
                                {run.new.score.toFixed(2)}
                            </span>
                            <span className="text-[11px] text-gray-500 ml-1">
                                (threshold {threshold.toFixed(2)})
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Reasoning */}
            <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1">
                    Reasoning (this run)
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                    {run.new.reasoning || <em className="text-gray-400">(no reasoning returned)</em>}
                </p>
                {run.original.reasoning && (
                    <details className="mt-2">
                        <summary className="text-[11px] text-gray-500 dark:text-gray-400 cursor-pointer">
                            Show original reasoning
                        </summary>
                        <p className="mt-1 text-xs text-gray-600 dark:text-gray-400 whitespace-pre-wrap">
                            {run.original.reasoning}
                        </p>
                    </details>
                )}
            </div>

            {/* Rendered prompts */}
            <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 space-y-2">
                <details>
                    <summary className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 cursor-pointer">
                        Rendered system prompt
                    </summary>
                    <pre className="mt-1 px-3 py-2 bg-gray-50 dark:bg-gray-800 rounded text-xs font-mono whitespace-pre-wrap text-gray-700 dark:text-gray-300 max-h-[220px] overflow-y-auto">
{run.rendered_system_prompt || '(empty)'}
                    </pre>
                </details>
                <details>
                    <summary className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 cursor-pointer">
                        Rendered user prompt
                    </summary>
                    <pre className="mt-1 px-3 py-2 bg-gray-50 dark:bg-gray-800 rounded text-xs font-mono whitespace-pre-wrap text-gray-700 dark:text-gray-300 max-h-[220px] overflow-y-auto">
{run.rendered_user_prompt || '(empty)'}
                    </pre>
                </details>
            </div>

            {/* Apply / test on entire report */}
            <div className="px-4 py-3 flex items-center justify-between">
                <div className="text-xs text-gray-600 dark:text-gray-400">
                    <p className="font-medium text-gray-700 dark:text-gray-300">Test on entire report</p>
                    <p className="text-[11px] mt-0.5">
                        Run this prompt against every article in this report's pipeline run for this query (preview, no DB writes).
                    </p>
                </div>
                <button
                    type="button"
                    onClick={onTestEntireReport}
                    className="px-4 py-2 bg-purple-600 text-white text-sm rounded-md hover:bg-purple-700 flex items-center gap-2"
                >
                    Test on entire report
                </button>
            </div>
        </div>
    );
}

interface BulkTestModalProps {
    articleCount: number;
    running: boolean;
    rows: CompareRow[];
    summary: string | null;
    error: string | null;
    onRun: () => void;
    onClose: () => void;
}

function BulkTestModal({ articleCount, running, rows, summary, error, onRun, onClose }: BulkTestModalProps) {
    return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
            <div
                className="bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg shadow-xl w-[calc(100vw-4rem)] max-w-[1100px] h-[calc(100vh-4rem)] flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
                    <div>
                        <h2 className="text-lg font-semibold">Test on entire report</h2>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                            {articleCount} article{articleCount === 1 ? '' : 's'} for this query. Preview only — nothing is written to the database.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700"
                    >
                        ✕
                    </button>
                </div>

                <div className="flex-shrink-0 px-6 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                    <div className="text-sm text-gray-600 dark:text-gray-400">
                        {summary ? <span className="font-medium text-gray-900 dark:text-gray-100">{summary}</span>
                                 : <span>Run the prompt against all {articleCount} articles to see the comparison.</span>}
                    </div>
                    <button
                        type="button"
                        onClick={onRun}
                        disabled={running || articleCount === 0}
                        className="px-4 py-1.5 rounded-md bg-purple-600 text-white text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {running ? 'Running…' : rows.length > 0 ? 'Run again' : 'Run'}
                    </button>
                </div>

                {error && (
                    <div className="flex-shrink-0 mx-6 my-3 text-xs text-red-600 dark:text-red-400 px-3 py-2 bg-red-50 dark:bg-red-900/20 rounded">
                        {error}
                    </div>
                )}

                <div className="flex-1 min-h-0 overflow-y-auto">
                    {rows.length > 0 && (
                        <table className="w-full text-xs">
                            <thead className="bg-gray-50 dark:bg-gray-800 sticky top-0">
                                <tr>
                                    <th className="text-left px-4 py-2 font-semibold text-gray-700 dark:text-gray-300">Article</th>
                                    <th className="px-3 py-2 font-semibold text-gray-700 dark:text-gray-300">Original</th>
                                    <th className="px-3 py-2 font-semibold text-gray-700 dark:text-gray-300">New</th>
                                    <th className="px-3 py-2 font-semibold text-gray-700 dark:text-gray-300">Δ</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                {rows.map(row => {
                                    const newR = row.new_result;
                                    const changed = newR && row.original_passed !== null && newR.passed !== row.original_passed;
                                    return (
                                        <tr key={row.article_id} className={changed ? 'bg-amber-50 dark:bg-amber-900/10' : ''}>
                                            <td className="px-4 py-2 max-w-[600px]">
                                                <div className="text-gray-900 dark:text-gray-100 truncate" title={row.title}>
                                                    {row.title || '(no title)'}
                                                </div>
                                                {row.pmid && <div className="text-[10px] text-gray-500 mt-0.5">PMID {row.pmid}</div>}
                                            </td>
                                            <td className="px-3 py-2 text-center whitespace-nowrap">
                                                <Badge passed={row.original_passed} />
                                                <div className="text-[10px] text-gray-500 mt-0.5 font-mono">
                                                    {row.original_score?.toFixed(2) ?? '—'}
                                                </div>
                                            </td>
                                            <td className="px-3 py-2 text-center whitespace-nowrap">
                                                {newR ? (
                                                    <>
                                                        <Badge passed={newR.passed} />
                                                        <div className="text-[10px] text-gray-500 mt-0.5 font-mono">
                                                            {newR.score.toFixed(2)}
                                                        </div>
                                                    </>
                                                ) : (
                                                    <span className="text-gray-400">—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-center text-[11px] font-medium whitespace-nowrap">
                                                {changed ? (
                                                    <span className={newR!.passed ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                                                        {newR!.passed ? '↑ now pass' : '↓ now fail'}
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-400">same</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
}
