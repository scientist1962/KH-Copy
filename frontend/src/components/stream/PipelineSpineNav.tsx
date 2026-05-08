/**
 * PipelineSpineNav — Draft v1
 *
 * Replaces the flat tab strip on EditStreamPage with a layout that mirrors
 * the actual pipeline shape:
 *
 *   [Identity]  |  Retrieval → Categorize → Synthesize  |  Models  |  Run  Curation
 *    (input)         ←—— pipeline stages ——→            (cross-      (operational)
 *                                                        cutting)
 *
 * The pipeline strip uses arrows between stages to communicate flow.
 * Identity, Models, Run, and Curation sit visually outside the spine
 * because they aren't pipeline stages — Identity describes the stream
 * globally, Models is per-stage but presented as a single config surface
 * for now, and Run/Curation are operational.
 */

import { ChevronRightIcon } from '@heroicons/react/24/solid';

export type SpineTab =
    | 'semantic'
    | 'retrieval'
    | 'filter'
    | 'presentation'
    | 'enrichment'
    | 'model-settings'
    | 'pipeline'
    | 'curation-notes';

interface SpineItem {
    id: SpineTab;
    label: string;
    accent: string;       // border-color class for active state
    activeText: string;   // text color class for active state
    sublabel?: string;    // small caption shown under the label
}

const IDENTITY: SpineItem = {
    id: 'semantic',
    label: 'Identity',
    accent: 'border-purple-500',
    activeText: 'text-purple-700 dark:text-purple-300',
    sublabel: 'Semantic space',
};

const PIPELINE_STAGES: SpineItem[] = [
    {
        id: 'retrieval',
        label: 'Retrieval',
        accent: 'border-blue-500',
        activeText: 'text-blue-700 dark:text-blue-300',
        sublabel: 'Search queries',
    },
    {
        id: 'filter',
        label: 'Filter',
        accent: 'border-amber-500',
        activeText: 'text-amber-700 dark:text-amber-300',
        sublabel: 'Per-query criteria',
    },
    {
        id: 'presentation',
        label: 'Categorize',
        accent: 'border-green-500',
        activeText: 'text-green-700 dark:text-green-300',
        sublabel: 'Categories & prompt',
    },
    {
        id: 'enrichment',
        label: 'Synthesize',
        accent: 'border-fuchsia-500',
        activeText: 'text-fuchsia-700 dark:text-fuchsia-300',
        sublabel: 'Summaries',
    },
];

const CROSS_CUTTING: SpineItem = {
    id: 'model-settings',
    label: 'Models',
    accent: 'border-indigo-500',
    activeText: 'text-indigo-700 dark:text-indigo-300',
    sublabel: 'Per-stage LLM',
};

const OPERATIONS: SpineItem[] = [
    {
        id: 'pipeline',
        label: 'Run',
        accent: 'border-orange-500',
        activeText: 'text-orange-700 dark:text-orange-300',
        sublabel: 'Workbench & execute',
    },
    {
        id: 'curation-notes',
        label: 'Curate',
        accent: 'border-teal-500',
        activeText: 'text-teal-700 dark:text-teal-300',
        sublabel: 'Post-run review',
    },
];

interface Props {
    activeTab: SpineTab;
    onSelect: (tab: SpineTab) => void;
}

export default function PipelineSpineNav({ activeTab, onSelect }: Props) {
    return (
        <div className="border-b border-gray-200 dark:border-gray-700 mb-4 flex-shrink-0">
            <div className="flex items-stretch flex-wrap gap-y-3">

                {/* Identity (input — sits outside pipeline) */}
                <Group label="Input">
                    <SpineCard
                        item={IDENTITY}
                        active={activeTab === IDENTITY.id}
                        onClick={() => onSelect(IDENTITY.id)}
                    />
                </Group>

                <Divider />

                {/* Pipeline spine — stages with arrows between them */}
                <Group label="Pipeline">
                    <div className="flex items-stretch gap-2">
                        {PIPELINE_STAGES.map((stage, i) => (
                            <div key={stage.id} className="flex items-stretch gap-2">
                                <SpineCard
                                    item={stage}
                                    active={activeTab === stage.id}
                                    onClick={() => onSelect(stage.id)}
                                    stageNumber={i + 1}
                                />
                                {i < PIPELINE_STAGES.length - 1 && (
                                    <div className="flex items-center text-gray-300 dark:text-gray-600 px-0.5">
                                        <ChevronRightIcon className="h-5 w-5" />
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </Group>

                <Divider />

                {/* Cross-cutting (per-stage but global config surface) */}
                <Group label="Cross-cutting">
                    <SpineCard
                        item={CROSS_CUTTING}
                        active={activeTab === CROSS_CUTTING.id}
                        onClick={() => onSelect(CROSS_CUTTING.id)}
                    />
                </Group>

                <Divider />

                {/* Operations (run + post-run) */}
                <Group label="Operations">
                    <div className="flex items-stretch gap-2">
                        {OPERATIONS.map(op => (
                            <SpineCard
                                key={op.id}
                                item={op}
                                active={activeTab === op.id}
                                onClick={() => onSelect(op.id)}
                            />
                        ))}
                    </div>
                </Group>

            </div>
        </div>
    );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-1.5 px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 dark:text-gray-500 px-1">
                {label}
            </span>
            <div>{children}</div>
        </div>
    );
}

function Divider() {
    return <div className="self-stretch w-px bg-gray-200 dark:bg-gray-700 mx-1" />;
}

function SpineCard({
    item,
    active,
    onClick,
    stageNumber,
}: {
    item: SpineItem;
    active: boolean;
    onClick: () => void;
    stageNumber?: number;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`group relative flex flex-col items-start gap-0.5 px-4 py-2 rounded-md border-2 transition-all min-w-[120px] text-left
                ${active
                    ? `${item.accent} bg-white dark:bg-gray-900 shadow-sm`
                    : 'border-transparent bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700/70'
                }`}
        >
            {stageNumber != null && (
                <span
                    className={`absolute -top-1.5 -left-1.5 flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold
                        ${active
                            ? `${item.accent.replace('border-', 'bg-')} text-white`
                            : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                        }`}
                >
                    {stageNumber}
                </span>
            )}
            <span
                className={`text-sm font-semibold transition-colors
                    ${active ? item.activeText : 'text-gray-700 dark:text-gray-300 group-hover:text-gray-900 dark:group-hover:text-white'}`}
            >
                {item.label}
            </span>
            {item.sublabel && (
                <span className="text-[11px] text-gray-500 dark:text-gray-500 leading-tight">
                    {item.sublabel}
                </span>
            )}
        </button>
    );
}
