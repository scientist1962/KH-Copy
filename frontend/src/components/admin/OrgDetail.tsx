/**
 * Organization Detail — shows members, streams, and invitations for a single org.
 * Displayed within the Admin page when an org is selected from OrganizationList.
 */

import { useState, useEffect, useCallback } from 'react';
import {
    ArrowLeftIcon,
    ArrowPathIcon,
    UsersIcon,
    SignalIcon,
    EnvelopeIcon,
    CheckCircleIcon,
    XCircleIcon,
    ClipboardDocumentIcon,
} from '@heroicons/react/24/outline';
import { adminApi } from '../../lib/api/adminApi';
import type { OrganizationWithStats, StreamSubscriptionStatus, Invitation } from '../../types/organization';
import type { User } from '../../types/user';

interface OrgDetailProps {
    orgId: number;
    onBack: () => void;
}

export function OrgDetail({ orgId, onBack }: OrgDetailProps) {
    const [org, setOrg] = useState<OrganizationWithStats | null>(null);
    const [members, setMembers] = useState<User[]>([]);
    const [streams, setStreams] = useState<StreamSubscriptionStatus[]>([]);
    const [invitations, setInvitations] = useState<Invitation[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [togglingStream, setTogglingStream] = useState<number | null>(null);
    const [copiedToken, setCopiedToken] = useState<string | null>(null);

    const loadData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [orgData, usersData, streamsData, invData] = await Promise.all([
                adminApi.getOrganization(orgId),
                adminApi.getAllUsers({ org_id: orgId }),
                adminApi.getOrgGlobalStreams(orgId),
                adminApi.getInvitations({ org_id: orgId }),
            ]);
            setOrg(orgData);
            setMembers(usersData.users);
            setStreams(streamsData);
            setInvitations(invData);
        } catch (err: any) {
            setError(err.message || 'Failed to load organization');
        } finally {
            setLoading(false);
        }
    }, [orgId]);

    useEffect(() => { loadData(); }, [loadData]);

    const handleToggleStream = async (streamId: number, isSubscribed: boolean) => {
        setTogglingStream(streamId);
        try {
            if (isSubscribed) {
                await adminApi.unsubscribeOrgFromGlobalStream(orgId, streamId);
            } else {
                await adminApi.subscribeOrgToGlobalStream(orgId, streamId);
            }
            setStreams(prev => prev.map(s =>
                s.stream_id === streamId ? { ...s, is_org_subscribed: !isSubscribed } : s
            ));
            // Update org stats
            setOrg(prev => prev ? { ...prev, stream_count: prev.stream_count + (isSubscribed ? -1 : 1) } : prev);
        } catch (err) {
            console.error('Failed to toggle stream subscription:', err);
        } finally {
            setTogglingStream(null);
        }
    };

    const handleCopyInviteUrl = (invitation: Invitation) => {
        navigator.clipboard.writeText(invitation.invite_url);
        setCopiedToken(invitation.token);
        setTimeout(() => setCopiedToken(null), 2000);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <ArrowPathIcon className="h-6 w-6 animate-spin text-gray-400" />
            </div>
        );
    }

    if (error || !org) {
        return (
            <div className="text-center py-12">
                <p className="text-red-500">{error || 'Organization not found'}</p>
                <button onClick={onBack} className="mt-4 text-blue-600 hover:underline">Back to Organizations</button>
            </div>
        );
    }

    const subscribedStreams = streams.filter(s => s.is_org_subscribed);
    const availableStreams = streams.filter(s => !s.is_org_subscribed);
    const pendingInvitations = invitations.filter(i => !i.accepted_at && !i.is_revoked);
    const acceptedInvitations = invitations.filter(i => i.accepted_at);

    const roleLabel = (role: string) => {
        switch (role) {
            case 'platform_admin': return 'Platform Admin';
            case 'org_admin': return 'Org Admin';
            case 'subscriber': return 'Subscriber';
            default: return role;
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <button onClick={onBack} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg">
                        <ArrowLeftIcon className="h-5 w-5 text-gray-500" />
                    </button>
                    <div>
                        <h2 className="text-xl font-bold text-gray-900 dark:text-white">{org.name}</h2>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            {org.member_count} member{org.member_count !== 1 ? 's' : ''} · {org.stream_count} stream{org.stream_count !== 1 ? 's' : ''} · {org.pending_invitation_count} pending invitation{org.pending_invitation_count !== 1 ? 's' : ''}
                            <span className={`ml-3 inline-block px-2 py-0.5 rounded text-xs font-medium ${
                                org.is_active ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                            }`}>{org.is_active ? 'Active' : 'Inactive'}</span>
                        </p>
                    </div>
                </div>
            </div>

            {/* Members */}
            <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center gap-2">
                    <UsersIcon className="h-4 w-4 text-gray-400" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Members ({members.length})</h3>
                </div>
                {members.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-gray-500 dark:text-gray-400 text-center">No members</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 dark:bg-gray-900/50">
                            <tr>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Email</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Name</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Role</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                            {members.map(user => (
                                <tr key={user.user_id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                                    <td className="px-4 py-2.5 text-gray-900 dark:text-white">{user.email}</td>
                                    <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300">{user.full_name || '—'}</td>
                                    <td className="px-4 py-2.5">
                                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                                            user.role === 'platform_admin' ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300' :
                                            user.role === 'org_admin' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' :
                                            'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                                        }`}>{roleLabel(user.role)}</span>
                                    </td>
                                    <td className="px-4 py-2.5">
                                        {user.is_active
                                            ? <CheckCircleIcon className="h-4 w-4 text-green-500" />
                                            : <XCircleIcon className="h-4 w-4 text-red-400" />
                                        }
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Streams */}
            <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center gap-2">
                    <SignalIcon className="h-4 w-4 text-gray-400" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Streams ({subscribedStreams.length} subscribed)</h3>
                </div>
                <div className="divide-y divide-gray-100 dark:divide-gray-700">
                    {subscribedStreams.map(stream => (
                        <div key={stream.stream_id} className="px-4 py-2.5 flex items-center justify-between">
                            <div>
                                <span className="text-sm font-medium text-gray-900 dark:text-white">{stream.stream_name}</span>
                                {stream.purpose && <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{stream.purpose}</span>}
                            </div>
                            <button
                                onClick={() => handleToggleStream(stream.stream_id, true)}
                                disabled={togglingStream === stream.stream_id}
                                className="text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                            >
                                {togglingStream === stream.stream_id ? 'Removing...' : 'Unsubscribe'}
                            </button>
                        </div>
                    ))}
                    {subscribedStreams.length === 0 && (
                        <p className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400 text-center">No subscribed streams</p>
                    )}
                </div>
                {availableStreams.length > 0 && (
                    <>
                        <div className="px-4 py-2 bg-gray-50 dark:bg-gray-900/50 border-t border-gray-200 dark:border-gray-700">
                            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Available to subscribe</span>
                        </div>
                        <div className="divide-y divide-gray-100 dark:divide-gray-700">
                            {availableStreams.map(stream => (
                                <div key={stream.stream_id} className="px-4 py-2.5 flex items-center justify-between opacity-60 hover:opacity-100 transition-opacity">
                                    <span className="text-sm text-gray-700 dark:text-gray-300">{stream.stream_name}</span>
                                    <button
                                        onClick={() => handleToggleStream(stream.stream_id, false)}
                                        disabled={togglingStream === stream.stream_id}
                                        className="text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                                    >
                                        {togglingStream === stream.stream_id ? 'Adding...' : 'Subscribe'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {/* Invitations */}
            <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center gap-2">
                    <EnvelopeIcon className="h-4 w-4 text-gray-400" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                        Invitations ({pendingInvitations.length} pending{acceptedInvitations.length > 0 ? `, ${acceptedInvitations.length} accepted` : ''})
                    </h3>
                </div>
                {invitations.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-gray-500 dark:text-gray-400 text-center">No invitations</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 dark:bg-gray-900/50">
                            <tr>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Email</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Role</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Status</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Expires</th>
                                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                            {invitations.map(inv => {
                                const isExpired = new Date(inv.expires_at) < new Date();
                                const status = inv.accepted_at ? 'Accepted' : inv.is_revoked ? 'Revoked' : isExpired ? 'Expired' : 'Pending';
                                return (
                                    <tr key={inv.invitation_id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                                        <td className="px-4 py-2.5 text-gray-900 dark:text-white">{inv.email}</td>
                                        <td className="px-4 py-2.5 text-gray-700 dark:text-gray-300">{roleLabel(inv.role)}</td>
                                        <td className="px-4 py-2.5">
                                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                                                status === 'Accepted' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' :
                                                status === 'Pending' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' :
                                                'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                                            }`}>{status}</span>
                                        </td>
                                        <td className="px-4 py-2.5 text-xs text-gray-500 dark:text-gray-400">
                                            {new Date(inv.expires_at).toLocaleDateString()}
                                        </td>
                                        <td className="px-4 py-2.5">
                                            {status === 'Pending' && (
                                                <button
                                                    onClick={() => handleCopyInviteUrl(inv)}
                                                    className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 flex items-center gap-1"
                                                    title="Copy invite URL"
                                                >
                                                    <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                                                    {copiedToken === inv.token ? 'Copied!' : 'Copy URL'}
                                                </button>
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
    );
}
