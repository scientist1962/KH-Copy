/**
 * Operations Page - Report queue, approvals, scheduler, and email management
 *
 * Routes handled:
 * - /operations              → Report Queue (pipeline monitoring)
 * - /operations/approvals    → Report Approval Queue (approval workflow)
 * - /operations/reports/:id/curate → Report Curation (editing, approval)
 * - /operations/scheduler    → Scheduler Management
 * - /operations/email-queue  → Email Queue (scheduled report email delivery)
 * - /operations/worker       → Worker Status (monitor and control background worker)
 */

import { Routes, Route, NavLink, Navigate, Outlet } from 'react-router-dom';
import {
    DocumentTextIcon,
    ClockIcon,
    ClipboardDocumentCheckIcon,
    EnvelopeIcon,
    ServerIcon,
} from '@heroicons/react/24/outline';
import { ReportQueue, SchedulerManagement, ReportApprovalQueue, ReportCuration, EmailQueueList, WorkerStatus } from '../components/operations';

function OperationsLayout() {
    return (
        <div className="flex flex-col h-full">
            {/* Tab Navigation */}
            <div className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                <nav className="flex gap-1 px-4" aria-label="Operations tabs">
                    <NavLink
                        to="/operations"
                        end
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                                isActive
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-300'
                            }`
                        }
                    >
                        <DocumentTextIcon className="h-4 w-4" />
                        Pipeline Runs
                    </NavLink>
                    <NavLink
                        to="/operations/approvals"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                                isActive
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-300'
                            }`
                        }
                    >
                        <ClipboardDocumentCheckIcon className="h-4 w-4" />
                        Approvals
                    </NavLink>
                    <NavLink
                        to="/operations/scheduler"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                                isActive
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-300'
                            }`
                        }
                    >
                        <ClockIcon className="h-4 w-4" />
                        Scheduler
                    </NavLink>
                    <NavLink
                        to="/operations/email-queue"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                                isActive
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-300'
                            }`
                        }
                    >
                        <EnvelopeIcon className="h-4 w-4" />
                        Email Queue
                    </NavLink>
                    <NavLink
                        to="/operations/worker"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                                isActive
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-300'
                            }`
                        }
                    >
                        <ServerIcon className="h-4 w-4" />
                        Worker
                    </NavLink>
                </nav>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-auto p-6">
                <Outlet />
            </div>
        </div>
    );
}

export default function OperationsPage() {
    return (
        <Routes>
            {/* Full-screen curation view (no tabs) */}
            <Route path="reports/:reportId/curate" element={<ReportCuration />} />

            {/* Standard operations layout with tabs */}
            <Route element={<OperationsLayout />}>
                <Route index element={<ReportQueue />} />
                <Route path="approvals" element={<ReportApprovalQueue />} />
                <Route path="executions/*" element={<Navigate to="/operations" replace />} />
                <Route path="scheduler" element={<SchedulerManagement />} />
                <Route path="email-queue" element={<EmailQueueList />} />
                <Route path="worker" element={<WorkerStatus />} />
            </Route>
            <Route path="*" element={<Navigate to="/operations" replace />} />
        </Routes>
    );
}
