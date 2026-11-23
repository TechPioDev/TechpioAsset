import { describe, expect, it } from 'vitest';
import { PERMISSIONS, type AgentStatus } from '@techpioasset/domain';
import {
  agentGates,
  agentSummary,
  refreshMessage,
  sortAgents,
  type AgentRow,
} from './laptop-agents';

const agent = (hostname: string, status: AgentStatus, over: Partial<AgentRow> = {}): AgentRow => ({
  id: hostname,
  hostname,
  serialNumber: null,
  platform: 'windows',
  agentVersion: '1.3.1',
  lastSeenAt: null,
  revokedAt: status === 'REVOKED' ? '2026-08-01T00:00:00Z' : null,
  status,
  updateAvailable: false,
  checksIn: true,
  refreshPending: false,
  refreshRefusal: null,
  ...over,
});

describe('laptop agents', () => {
  it('lists problems first and revoked laptops last', () => {
    const sorted = sortAgents([
      agent('B', 'ONLINE'),
      agent('A', 'REVOKED'),
      agent('C', 'CREDENTIAL_REJECTED'),
      agent('D', 'OFFLINE'),
      agent('E', 'ACTIVE'),
    ]);
    expect(sorted.map((a) => a.hostname)).toEqual(['C', 'D', 'E', 'B', 'A']);
  });

  it('summarises only the counts there are', () => {
    expect(
      agentSummary([agent('a', 'ONLINE'), agent('b', 'ONLINE'), agent('c', 'REVOKED')]),
    ).toMatch(/^2 .* · 1 /);
    expect(agentSummary([])).toBe('');
  });

  it('offers Refresh now only on a live agent that checks in, to someone with ingest', () => {
    const ingest = [PERMISSIONS.DISCOVERY_INGEST];
    expect(agentGates(agent('a', 'ONLINE'), ingest).refresh).toBe(true);
    expect(agentGates(agent('a', 'ACTIVE', { checksIn: false }), ingest).refresh).toBe(false);
    expect(agentGates(agent('a', 'ONLINE', { refreshPending: true }), ingest).refresh).toBe(false);
    expect(agentGates(agent('a', 'REVOKED'), ingest).refresh).toBe(false);
    expect(agentGates(agent('a', 'ONLINE'), []).refresh).toBe(false);
  });

  it('offers revoke only to reconcile, and never twice', () => {
    const reconcile = [PERMISSIONS.DISCOVERY_RECONCILE];
    expect(agentGates(agent('a', 'OFFLINE'), reconcile).revoke).toBe(true);
    expect(agentGates(agent('a', 'REVOKED'), reconcile).revoke).toBe(false);
    expect(agentGates(agent('a', 'OFFLINE'), [PERMISSIONS.DISCOVERY_INGEST]).revoke).toBe(false);
  });

  it('says honestly when an offline laptop will answer', () => {
    expect(refreshMessage('DALBEIR', 'ONLINE')).toMatch(/within 5 minutes/);
    expect(refreshMessage('DALBEIR', 'OFFLINE')).toMatch(/as soon as it is switched on/);
  });
});
