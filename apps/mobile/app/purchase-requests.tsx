import { useCallback, useEffect, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PERMISSIONS } from '@techpioasset/domain';
import { TONE_PALETTE_DARK, TONE_PALETTE_LIGHT } from '@techpioasset/ui-tokens';
import { useSession } from '../src/providers/session';
import { useTheme } from '../src/theme';
import { formatMoney } from '../src/lib/format';
import { PR_LABEL, PR_TONE, prPersonName, type PrRow } from '../src/lib/purchase-requests';
import {
  Card,
  Chevron,
  EmptyState,
  Fab,
  IconBadge,
  ListSkeleton,
  PullRefresh,
  StatusPill,
} from '../src/components/ui';

/**
 * Purchase requests (v3.27) - the web's Procurement > Requests list. Waiting
 * ones first, because that is what an approver opens this for.
 */
export default function PurchaseRequestsScreen() {
  const { api, user } = useSession();
  const router = useRouter();
  const { c, scheme, spacing } = useTheme();
  const palette = scheme === 'dark' ? TONE_PALETTE_DARK : TONE_PALETTE_LIGHT;
  const canCreate = user?.permissions.includes(PERMISSIONS.PROCUREMENT_PR_CREATE) ?? false;

  const [rows, setRows] = useState<PrRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const all = (await api.request<PrRow[]>('/procurement/requests?pageSize=100')) ?? [];
      const waiting = (s: string) => s === 'SUBMITTED';
      setRows([...all].sort((a, b) => Number(waiting(b.status)) - Number(waiting(a.status))));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect(() => void load(), [load]);
  // Back from raising or deciding one: the list should already say so.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <FlatList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={(r) => r.id}
        refreshControl={<PullRefresh refreshing={loading} onRefresh={load} />}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 96, flexGrow: 1 }}
        ListEmptyComponent={
          loading ? (
            <ListSkeleton />
          ) : failed ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="Could not load requests"
              message="Pull down to try again."
            />
          ) : (
            <EmptyState
              icon="cart-outline"
              title="No purchase requests"
              message={
                canCreate
                  ? 'Raise one with the + button and it routes to an approver.'
                  : 'Requests raised in your company appear here.'
              }
            />
          )
        }
        renderItem={({ item }) => {
          const tone = palette[PR_TONE[item.status] ?? 'neutral'];
          return (
            <Card
              onPress={() => router.push(`/purchase-request/${item.id}`)}
              style={{
                marginBottom: spacing.md,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
              }}
            >
              <IconBadge icon="cart-outline" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>
                  {item.prNumber}
                </Text>
                <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }} numberOfLines={2}>
                  {item.justification}
                </Text>
                <Text style={{ color: c.subtle, fontSize: 12, marginTop: 4 }} numberOfLines={1}>
                  {[
                    prPersonName(item.requester),
                    item.estimatedTotal
                      ? `est. ${formatMoney(item.estimatedTotal, item.currency ?? 'INR')}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <View style={{ marginTop: 8 }}>
                  <StatusPill
                    label={PR_LABEL[item.status] ?? item.status}
                    bg={tone.bg}
                    fg={tone.fg}
                  />
                </View>
              </View>
              <Chevron />
            </Card>
          );
        }}
      />
      {canCreate ? (
        <Fab label="New purchase request" onPress={() => router.push('/purchase-request/new')} />
      ) : null}
    </View>
  );
}
