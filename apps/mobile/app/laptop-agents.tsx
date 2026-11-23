import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { TONE_PALETTE_DARK, TONE_PALETTE_LIGHT } from '@techpioasset/ui-tokens';
import { confirm } from '../src/components/confirm';
import { toast } from '../src/components/toast';
import { problemMessage } from '../src/lib/asset-admin';
import {
  AGENT_HINT,
  AGENT_TONE,
  agentGates,
  agentLabel,
  agentSummary,
  refreshMessage,
  sortAgents,
  type AgentRow,
  type NotEnrolled,
} from '../src/lib/laptop-agents';
import { useSession } from '../src/providers/session';
import { useTheme } from '../src/theme';
import {
  Button,
  Card,
  EmptyState,
  IconBadge,
  ListSkeleton,
  PullRefresh,
  StatusPill,
} from '../src/components/ui';

const ago = (v: string | null) => {
  if (!v) return 'never';
  const min = Math.round((Date.now() - new Date(v).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};

/**
 * Laptop agents (v3.27) - the web's Discovery > Agents list on the phone, for
 * IT walking the floor: which laptops are on, which need their agent fixed,
 * which have none. The enrolment token and the install command stay on the
 * web; a phone is not where an installer is run.
 */
export default function LaptopAgentsScreen() {
  const { api, user } = useSession();
  const router = useRouter();
  const { c, scheme, spacing } = useTheme();
  const palette = scheme === 'dark' ? TONE_PALETTE_DARK : TONE_PALETTE_LIGHT;
  const permissions = user?.permissions ?? [];

  const [tab, setTab] = useState<'agents' | 'missing'>('agents');
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [missing, setMissing] = useState<NotEnrolled | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, notEnrolled] = await Promise.all([
        api.request<AgentRow[]>('/discovery/agents'),
        api.request<NotEnrolled>('/discovery/agents/not-enrolled').catch(() => null),
      ]);
      setAgents(sortAgents(rows ?? []));
      setMissing(notEnrolled);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  async function refresh(a: AgentRow) {
    const name = a.hostname ?? 'This laptop';
    setBusy(a.id);
    try {
      const live = await api.request<{ status: AgentRow['status'] }>(
        `/discovery/agents/${a.id}/refresh`,
        { method: 'POST', body: {} },
      );
      toast.success(refreshMessage(name, live?.status ?? a.status));
      await load();
    } catch (caught) {
      toast.error(problemMessage(caught, 'Could not ask the laptop to refresh.'));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(a: AgentRow) {
    const name = a.hostname ?? 'this laptop';
    const ok = await confirm({
      title: `Revoke the agent on ${name}?`,
      message:
        'Its credential stops working at once and it can no longer report. Installing the agent again enrols it afresh.',
      confirmLabel: 'Revoke',
      destructive: true,
    });
    if (!ok) return;
    setBusy(a.id);
    try {
      await api.request(`/discovery/agents/${a.id}`, { method: 'DELETE' });
      toast.success(`Agent on ${name} revoked`);
      await load();
    } catch (caught) {
      toast.error(problemMessage(caught, 'Could not revoke the agent.'));
    } finally {
      setBusy(null);
    }
  }

  const tabButton = (key: typeof tab, label: string) => (
    <Pressable
      key={key}
      onPress={() => setTab(key)}
      accessibilityRole="tab"
      accessibilityState={{ selected: tab === key }}
      style={{
        flex: 1,
        paddingVertical: 10,
        alignItems: 'center',
        borderBottomWidth: 2,
        borderBottomColor: tab === key ? c.brand : 'transparent',
      }}
    >
      <Text style={{ color: tab === key ? c.brand : c.muted, fontWeight: '700', fontSize: 14 }}>
        {label}
      </Text>
    </Pressable>
  );

  const header = (
    <View style={{ marginBottom: spacing.lg }}>
      <View style={{ flexDirection: 'row', marginBottom: spacing.md }}>
        {tabButton('agents', `Enrolled (${agents.length})`)}
        {tabButton('missing', `No agent (${missing?.notEnrolled ?? 0})`)}
      </View>
      <Text style={{ color: c.muted, fontSize: 13 }}>
        {tab === 'agents'
          ? agentSummary(agents) || 'No laptop has enrolled yet.'
          : (missing?.summary ?? '')}
      </Text>
    </View>
  );

  if (tab === 'missing') {
    return (
      <FlatList
        style={{ flex: 1, backgroundColor: c.background }}
        data={missing?.rows ?? []}
        keyExtractor={(r) => r.id}
        refreshControl={<PullRefresh refreshing={loading} onRefresh={load} />}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? (
            <ListSkeleton />
          ) : (
            <EmptyState
              icon="checkmark-done-outline"
              title="Every laptop has an agent"
              message="Laptops and desktops in the register all report."
            />
          )
        }
        renderItem={({ item }) => (
          <Card
            onPress={() => router.push(`/asset/${item.id}`)}
            style={{
              marginBottom: spacing.md,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
            }}
          >
            <IconBadge icon="laptop-outline" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                {[
                  item.assetTag,
                  item.serialNumber,
                  item.holder ? `${item.holder}${item.holderLeft ? ' (left)' : ''}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {item.reason === 'no-serial' ? (
                <Text style={{ color: palette.warning.fg, fontSize: 12, marginTop: 4 }}>
                  No serial number on record, so an installed agent could never be matched to it.
                </Text>
              ) : null}
            </View>
          </Card>
        )}
      />
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.background }}
      data={agents}
      keyExtractor={(r) => r.id}
      refreshControl={<PullRefresh refreshing={loading} onRefresh={load} />}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
      ListHeaderComponent={header}
      ListEmptyComponent={
        loading ? (
          <ListSkeleton />
        ) : failed ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="Could not load the agents"
            message="Pull down to try again."
          />
        ) : (
          <EmptyState
            icon="laptop-outline"
            title="No laptop has enrolled yet"
            message="Laptops appear here once the agent is installed on them from the web."
          />
        )
      }
      renderItem={({ item }) => {
        const tone = palette[AGENT_TONE[item.status]];
        const gates = agentGates(item, permissions);
        return (
          <Card style={{ marginBottom: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <IconBadge icon="laptop-outline" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>
                  {item.hostname ?? 'Unnamed laptop'}
                </Text>
                <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                  {[
                    item.serialNumber,
                    item.agentVersion ? `agent ${item.agentVersion}` : null,
                    `seen ${ago(item.lastSeenAt)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <StatusPill label={agentLabel(item.status)} bg={tone.bg} fg={tone.fg} />
            </View>
            <Text style={{ color: c.subtle, fontSize: 12, marginTop: spacing.sm, lineHeight: 17 }}>
              {item.refreshPending
                ? 'Refresh asked for - waiting for its next check-in.'
                : AGENT_HINT[item.status]}
              {item.updateAvailable && item.status !== 'REVOKED' ? ' An update is available.' : ''}
            </Text>
            {gates.refresh || gates.revoke ? (
              <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.md }}>
                {gates.refresh ? (
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Refresh now"
                      variant="secondary"
                      icon="refresh"
                      loading={busy === item.id}
                      disabled={busy !== null}
                      onPress={() => void refresh(item)}
                    />
                  </View>
                ) : null}
                {gates.revoke ? (
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Revoke"
                      variant="ghost"
                      icon="close-circle-outline"
                      disabled={busy !== null}
                      onPress={() => void revoke(item)}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </Card>
        );
      }}
    />
  );
}
