import {
  AGENT_HEARTBEAT_INTERVAL_MINUTES,
  AGENT_STATUS_LABELS,
  LATEST_AGENT_VERSION,
  PERMISSIONS,
  type AgentStatus,
} from '@techpioasset/domain';
import type { Tone } from '@techpioasset/ui-tokens';

/**
 * The laptop agents on the phone (v3.27) - the web's Discovery > Agents list:
 * which laptops are on right now, which report daily, which the portal is
 * refusing, and which in the register have no agent at all.
 */
export interface AgentRow {
  id: string;
  hostname: string | null;
  serialNumber: string | null;
  platform: string | null;
  agentVersion: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  status: AgentStatus;
  updateAvailable: boolean;
  checksIn: boolean;
  refreshPending: boolean;
  refreshRefusal: string | null;
}

export interface NotEnrolled {
  total: number;
  notEnrolled: number;
  summary: string;
  rows: {
    id: string;
    name: string;
    assetTag: string;
    serialNumber: string | null;
    holder: string | null;
    holderLeft?: boolean;
    reason: 'no-agent' | 'no-serial';
  }[];
}

/** Same tones as the web pill. */
export const AGENT_TONE: Record<AgentStatus, Tone> = {
  ONLINE: 'success',
  ACTIVE: 'info',
  OFFLINE: 'warning',
  CREDENTIAL_REJECTED: 'critical',
  REVOKED: 'neutral',
};

export const agentLabel = (s: AgentStatus) => AGENT_STATUS_LABELS[s];

/** The web pill's hover text, as a line under the row (a phone has no hover). */
export const AGENT_HINT: Record<AgentStatus, string> = {
  ONLINE: `On and connected - it checks in every ${AGENT_HEARTBEAT_INTERVAL_MINUTES} minutes.`,
  ACTIVE: `Reports once a day, so it cannot show whether it is on now. Update it to ${LATEST_AGENT_VERSION} for Online/Offline.`,
  OFFLINE: 'Not heard from recently: switched off, asleep, or without internet.',
  CREDENTIAL_REJECTED:
    'Trying to report, but its credential is refused. Run the fix command on it from the web.',
  REVOKED: 'This laptop can no longer report.',
};

const ORDER: Record<AgentStatus, number> = {
  CREDENTIAL_REJECTED: 0,
  OFFLINE: 1,
  ACTIVE: 2,
  ONLINE: 3,
  REVOKED: 4,
};

/** Problems first, revoked last, then by name - the order someone fixing things wants. */
export function sortAgents(rows: readonly AgentRow[]): AgentRow[] {
  return [...rows].sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] || (a.hostname ?? '').localeCompare(b.hostname ?? ''),
  );
}

/** "3 online · 5 reporting daily · 11 needs reinstall" - only the non-zero ones. */
export function agentSummary(rows: readonly AgentRow[]): string {
  const count = (s: AgentStatus) => rows.filter((r) => r.status === s).length;
  return (['ONLINE', 'ACTIVE', 'CREDENTIAL_REJECTED', 'OFFLINE', 'REVOKED'] as AgentStatus[])
    .map((s) => [count(s), agentLabel(s).toLowerCase()] as const)
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');
}

export interface AgentGates {
  refresh: boolean;
  revoke: boolean;
}

/** What this person may do to this agent - the web's rules (ingest / reconcile). */
export function agentGates(agent: AgentRow, permissions: readonly string[]): AgentGates {
  const live = agent.status !== 'REVOKED' && !agent.revokedAt;
  return {
    // Only agents from 1.3.0 check in, so only they can be asked to refresh.
    refresh:
      live &&
      agent.checksIn &&
      !agent.refreshPending &&
      permissions.includes(PERMISSIONS.DISCOVERY_INGEST),
    revoke: live && permissions.includes(PERMISSIONS.DISCOVERY_RECONCILE),
  };
}

/** What the person is told after pressing Refresh now. */
export function refreshMessage(name: string, status: AgentStatus): string {
  return status === 'ONLINE'
    ? `Asked ${name} for fresh details. They arrive within ${AGENT_HEARTBEAT_INTERVAL_MINUTES} minutes.`
    : `${name} is offline. It sends fresh details as soon as it is switched on.`;
}
