import { useCallback, useEffect, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { TONE_PALETTE_DARK, TONE_PALETTE_LIGHT } from '@techpioasset/ui-tokens';
import { formatMoney } from '../src/lib/format';
import { barShare, sortBudgets, utilisationTone, type BudgetReport } from '../src/lib/budgets';
import { useSession } from '../src/providers/session';
import { useTheme } from '../src/theme';
import { Card, EmptyState, IconBadge, ListSkeleton, PullRefresh } from '../src/components/ui';

const fmtDate = (v: string) =>
  new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Budgets (v3.27) - how much of each cost centre's budget is spoken for,
 * before an approver says yes to one more purchase. Read only; cost centres
 * and budgets are set up on the web.
 */
export default function BudgetsScreen() {
  const { api } = useSession();
  const { c, scheme, spacing } = useTheme();
  const palette = scheme === 'dark' ? TONE_PALETTE_DARK : TONE_PALETTE_LIGHT;

  const [report, setReport] = useState<BudgetReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await api.request<BudgetReport>('/budgets/report'));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  const rows = report ? sortBudgets(report.rows) : [];
  const currency = rows[0]?.currency ?? 'INR';

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.background }}
      data={rows}
      keyExtractor={(r) => r.id}
      refreshControl={<PullRefresh refreshing={loading} onRefresh={load} />}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
      ListHeaderComponent={
        report && rows.length > 0 ? (
          // One card of rows, not three tiles: a rupee total does not fit a
          // third of a phone's width and was being cut to "I…".
          <Card style={{ marginBottom: spacing.lg, gap: spacing.sm }}>
            {(
              [
                ['wallet-outline', 'Budgeted', report.totals.amount],
                ['lock-closed-outline', 'Committed', report.totals.committed],
                ['trending-down-outline', 'Remaining', report.totals.remaining],
              ] as const
            ).map(([icon, label, value]) => (
              <View
                key={label}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
              >
                <IconBadge icon={icon} />
                <Text style={{ color: c.muted, fontSize: 14, flex: 1 }}>{label}</Text>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>
                  {formatMoney(value, currency)}
                </Text>
              </View>
            ))}
          </Card>
        ) : null
      }
      ListEmptyComponent={
        loading ? (
          <ListSkeleton />
        ) : failed ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="Could not load budgets"
            message="Pull down to try again."
          />
        ) : (
          <EmptyState
            icon="wallet-outline"
            title="No budgets for this period"
            message="Until a cost centre has a budget for the current period, requests charged to it cannot be approved. Budgets are set up on the web."
          />
        )
      }
      renderItem={({ item }) => {
        const tone = palette[utilisationTone(item.utilisationPercent)];
        return (
          <Card style={{ marginBottom: spacing.md }}>
            <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>
              {item.costCentre.code} — {item.name}
            </Text>
            <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
              {fmtDate(item.periodStart)} to {fmtDate(item.periodEnd)}
            </Text>
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={`${item.utilisationPercent}% committed`}
              style={{
                height: 8,
                borderRadius: 4,
                backgroundColor: c.border,
                marginTop: spacing.md,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  width: `${barShare(item.utilisationPercent) * 100}%`,
                  height: 8,
                  backgroundColor: tone.fg,
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
              <Text style={{ color: c.muted, fontSize: 12 }}>
                {formatMoney(item.committed, item.currency)} of{' '}
                {formatMoney(item.amount, item.currency)}
              </Text>
              <Text style={{ color: tone.fg, fontSize: 12, fontWeight: '700' }}>
                {item.utilisationPercent}%
              </Text>
            </View>
            <Text style={{ color: c.text, fontSize: 13, marginTop: 4 }}>
              {formatMoney(item.remaining, item.currency)} left
            </Text>
          </Card>
        );
      }}
    />
  );
}
