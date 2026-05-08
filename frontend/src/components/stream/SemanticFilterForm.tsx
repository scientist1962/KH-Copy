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
import { ClipboardDocumentIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, ChevronUpIcon, BeakerIcon } from '@heroicons/react/24/outline';
import { RetrievalConfig, SemanticFilter, ResearchStream, Report } from '../../types';
import { promptTestingApi, SlugInfo } from '../../lib/api/promptTestingApi';
import { retrievalTestingApi, FilterResultItem } from '../../lib/api/retrievalTestingApi';
import { reportApi } from '../../lib/api/reportApi';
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
    const [selectedWipId, setSelectedWipId] = useState<number | 'all'>('all');
    const [testRows, setTestRows] = useState<CompareRow[]>([]);
    const [testing, setTesting] = useState(false);
    const [testError, setTestError] = useState<string | null>(null);
    const [lastSummary, setLastSummary] = useState<string | null>(null);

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
                // Default to "all" — user can drill into a specific article from the dropdown
                setSelectedWipId('all');
                // Clear stale results
                setTestRows([]);
                setLastSummary(null);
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

    const runTest = async () => {
        if (!selectedReportId || !selectedQuery) return;
        if (wipForQuery.length === 0) {
            setTestError(
                `No WIP articles found for ${selectedQuery.query_id} in this report. ` +
                `Pick a report that ran this query.`
            );
            return;
        }

        // Narrow to the selected article when in single-article mode
        const toTest = selectedWipId === 'all'
            ? wipForQuery
            : wipForQuery.filter(w => w.id === selectedWipId);

        if (toTest.length === 0) {
            setTestError('No article selected to test.');
            return;
        }

        setTesting(true);
        setTestError(null);
        setTestRows([]);
        setLastSummary(null);
        try {
            // Build canonical articles from WIP records (the testFilter endpoint expects this shape)
            const canonicalArticles = toTest.map(w => ({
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
            })) as any;

            const llmConfig = stream?.llm_config?.semantic_filter ?? undefined;
            const response = await retrievalTestingApi.testFilter({
                articles: canonicalArticles,
                prompt: filter.prompt,
                threshold: filter.threshold,
                output_type: 'number',
                llm_config: llmConfig,
            });

            // Build comparison rows by id
            const newByPmid = new Map<string, FilterResultItem>();
            response.results.forEach(r => {
                const key = r.article.pmid || r.article.id;
                if (key) newByPmid.set(String(key), r);
            });
            const rows: CompareRow[] = toTest.map(w => {
                const key = w.pmid || String(w.id);
                return {
                    article_id: String(w.id),
                    title: w.title || '',
                    pmid: w.pmid ?? null,
                    original_passed: w.passed_semantic_filter,
                    original_score: w.filter_score,
                    original_reason: w.filter_score_reason,
                    new_result: newByPmid.get(String(key)) ?? null,
                };
            });
            setTestRows(rows);

            const changedCount = rows.filter(
                r => r.new_result && r.original_passed !== null
                    && r.new_result.passed !== r.original_passed
            ).length;
            setLastSummary(
                `${response.passed}/${response.count} pass under new filter (${changedCount} changed status from the original run).`
            );
        } catch (err: any) {
            console.error('Filter test failed:', err);
            setTestError(err?.response?.data?.detail || err?.message || 'Test failed');
        } finally {
            setTesting(false);
        }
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

    return (
        <div className="flex h-full min-h-0 gap-4">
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

                {/* Test panel — replays the filter against past WIP articles */}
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
                            {lastSummary && (
                                <span className="text-[11px] text-gray-500 dark:text-gray-400 ml-2">
                                    — {lastSummary}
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
                                        Article
                                    </label>
                                    <select
                                        value={String(selectedWipId)}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            setSelectedWipId(v === 'all' ? 'all' : parseInt(v, 10));
                                        }}
                                        disabled={loadingWip || wipForQuery.length === 0}
                                        className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white disabled:opacity-50"
                                    >
                                        <option value="all">
                                            {loadingWip
                                                ? 'Loading articles…'
                                                : `All articles (${wipForQuery.length})`}
                                        </option>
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
                                    disabled={!selectedReportId || !selectedQuery || testing || !filter.prompt.system_prompt.trim() || wipForQuery.length === 0}
                                    className="px-4 py-1.5 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {testing ? 'Running…' : 'Run test'}
                                </button>
                            </div>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                Loads WIP articles from the selected report's pipeline run for this
                                query — both passers and rejects. Pick a single article to iterate quickly,
                                or run on all to see how the prompt change shifts the cutoff. The label
                                shows each article's <em>original</em> pass/fail and score.
                            </p>

                            {testError && (
                                <div className="text-xs text-red-600 dark:text-red-400 px-3 py-2 bg-red-50 dark:bg-red-900/20 rounded">
                                    {testError}
                                </div>
                            )}

                            {testRows.length > 0 && (
                                <div className="border border-gray-200 dark:border-gray-700 rounded-md max-h-[400px] overflow-y-auto">
                                    <table className="w-full text-xs">
                                        <thead className="bg-gray-50 dark:bg-gray-800 sticky top-0">
                                            <tr>
                                                <th className="text-left px-3 py-2 font-semibold text-gray-700 dark:text-gray-300">Article</th>
                                                <th className="px-2 py-2 font-semibold text-gray-700 dark:text-gray-300">Original</th>
                                                <th className="px-2 py-2 font-semibold text-gray-700 dark:text-gray-300">New</th>
                                                <th className="px-2 py-2 font-semibold text-gray-700 dark:text-gray-300">Δ</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                            {testRows.map(row => {
                                                const newR = row.new_result;
                                                const changed = newR && row.original_passed !== null && newR.passed !== row.original_passed;
                                                return (
                                                    <tr key={row.article_id} className={changed ? 'bg-amber-50 dark:bg-amber-900/10' : ''}>
                                                        <td className="px-3 py-2 max-w-[480px]">
                                                            <div className="text-gray-900 dark:text-gray-100 truncate" title={row.title}>
                                                                {row.title || '(no title)'}
                                                            </div>
                                                            {row.pmid && (
                                                                <div className="text-[10px] text-gray-500 mt-0.5">PMID {row.pmid}</div>
                                                            )}
                                                        </td>
                                                        <td className="px-2 py-2 text-center whitespace-nowrap">
                                                            <Badge passed={row.original_passed} />
                                                            <div className="text-[10px] text-gray-500 mt-0.5 font-mono">
                                                                {row.original_score?.toFixed(2) ?? '—'}
                                                            </div>
                                                        </td>
                                                        <td className="px-2 py-2 text-center whitespace-nowrap">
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
                                                        <td className="px-2 py-2 text-center text-[11px] font-medium whitespace-nowrap">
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
                                </div>
                            )}
                        </div>
                    )}
                </div>

            </div>
        </div>
    );
}

function Badge({ passed }: { passed: boolean | null }) {
    if (passed === null) return <span className="text-gray-400 text-[11px]">—</span>;
    return passed
        ? <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 rounded">PASS</span>
        : <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 rounded">FAIL</span>;
}
