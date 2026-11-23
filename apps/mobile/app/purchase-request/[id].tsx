import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { PERMISSIONS } from '@techpioasset/domain';
import { TONE_PALETTE_DARK, TONE_PALETTE_LIGHT } from '@techpioasset/ui-tokens';
import { ChipPicker } from '../../src/components/chip-picker';
import { confirm } from '../../src/components/confirm';
import { toast } from '../../src/components/toast';
import { problemMessage } from '../../src/lib/asset-admin';
import { formatMoney } from '../../src/lib/format';
import {
  PR_LABEL,
  PR_TONE,
  prActions,
  prPersonName,
  type PrDetail,
} from '../../src/lib/purchase-requests';
import { useSession } from '../../src/providers/session';
import { useTheme } from '../../src/theme';
import {
  Button,
  Card,
  DetailSkeleton,
  EmptyState,
  Field,
  Screen,
  SectionTitle,
  StatusPill,
} from '../../src/components/ui';

const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleDateString() : '—');

/**
 * One purchase request (v3.27) - the web detail page: the reason, what it is
 * charged to, the lines, and the one next step this person can take. Quotes
 * (RFQ) stay on the web, where several suppliers' figures fit side by side.
 */
export default function PurchaseRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, user } = useSession();
  const router = useRouter();
  const { c, scheme, spacing } = useTheme();
  const palette = scheme === 'dark' ? TONE_PALETTE_DARK : TONE_PALETTE_LIGHT;

  const [pr, setPr] = useState<PrDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [vendorId, setVendorId] = useState('');

  const load = useCallback(async () => {
    try {
      setPr(await api.request<PrDetail>(`/procurement/requests/${id}`));
      setFailed(null);
    } catch (caught) {
      setFailed(problemMessage(caught, 'Could not load this request.'));
    }
  }, [api, id]);
  useEffect(() => void load(), [load]);

  const canConvert = user?.permissions.includes(PERMISSIONS.PROCUREMENT_PR_CONVERT) ?? false;
  useEffect(() => {
    if (!canConvert || pr?.status !== 'APPROVED') return;
    api
      .request<{ id: string; name: string }[]>('/vendors?pageSize=100')
      .then((rows) => setVendors(rows ?? []))
      .catch(() => setVendors([]));
  }, [api, canConvert, pr?.status]);

  if (failed) {
    return (
      <Screen>
        <EmptyState
          icon="alert-circle-outline"
          title="Could not open the request"
          message={failed}
        />
      </Screen>
    );
  }
  if (!pr) return <DetailSkeleton />;

  const actions = prActions(pr, user);
  const tone = palette[PR_TONE[pr.status] ?? 'neutral'];
  const currency = pr.currency ?? 'INR';

  async function run(kind: string, path: string, body: object, done: string) {
    setBusy(kind);
    try {
      await api.request(`/procurement/requests/${id}/${path}`, { method: 'POST', body });
      toast.success(done);
      await load();
    } catch (caught) {
      toast.error(problemMessage(caught, 'That did not go through. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    const ok = await confirm({
      title: `Reject ${pr!.prNumber}?`,
      message: reason.trim()
        ? `The requester sees your reason: "${reason.trim()}".`
        : 'Add a reason above so the requester knows what to change.',
      confirmLabel: 'Reject',
      destructive: true,
    });
    if (ok)
      await run(
        'reject',
        'decision',
        { decision: 'REJECT', ...(reason.trim() ? { reason: reason.trim() } : {}) },
        'Request rejected',
      );
  }

  async function convert() {
    setBusy('convert');
    try {
      const out = await api.request<{ purchaseOrderId: string }>(
        `/procurement/requests/${id}/convert`,
        {
          method: 'POST',
          body: vendorId ? { vendorId } : {},
        },
      );
      toast.success('Purchase order drafted');
      router.replace(`/purchase-order/${out.purchaseOrderId}`);
    } catch (caught) {
      toast.error(problemMessage(caught, 'Could not create the purchase order.'));
    } finally {
      setBusy(null);
    }
  }

  const row = (k: string, v: string) => (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: spacing.md,
        paddingVertical: 4,
      }}
    >
      <Text style={{ color: c.muted, fontSize: 13 }}>{k}</Text>
      <Text
        style={{
          color: c.text,
          fontSize: 13,
          fontWeight: '600',
          flexShrink: 1,
          textAlign: 'right',
        }}
      >
        {v}
      </Text>
    </View>
  );

  return (
    <Screen scroll>
      <Card style={{ marginBottom: spacing.lg }}>
        <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{pr.prNumber}</Text>
        <View style={{ flexDirection: 'row', marginTop: 8 }}>
          <StatusPill label={PR_LABEL[pr.status] ?? pr.status} bg={tone.bg} fg={tone.fg} />
        </View>
        <View style={{ marginTop: spacing.md }}>
          {row('Raised by', prPersonName(pr.requester))}
          {row('Raised on', fmtDate(pr.createdAt))}
          {row('Needed by', fmtDate(pr.neededBy))}
          {pr.estimatedTotal ? row('Estimate', formatMoney(pr.estimatedTotal, currency)) : null}
        </View>
      </Card>

      <SectionTitle>Why it is needed</SectionTitle>
      <Card style={{ marginBottom: spacing.lg }}>
        <Text style={{ color: c.text, fontSize: 14, lineHeight: 20 }}>{pr.justification}</Text>
        {pr.rejectedReason ? (
          <View
            style={{
              marginTop: spacing.md,
              padding: spacing.md,
              borderRadius: 10,
              backgroundColor: palette.critical.bg,
            }}
          >
            <Text style={{ color: palette.critical.fg, fontSize: 13 }}>
              Rejected: {pr.rejectedReason}
            </Text>
          </View>
        ) : null}
      </Card>

      {pr.costCentre ? (
        <>
          <SectionTitle>Charged to</SectionTitle>
          <Card style={{ marginBottom: spacing.lg }}>
            <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
              {pr.costCentre.code} — {pr.costCentre.name}
            </Text>
            <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>
              {pr.committedAmount
                ? `${formatMoney(pr.committedAmount, currency)} held against the budget since ${fmtDate(pr.committedAt)}`
                : pr.status === 'CANCELLED'
                  ? 'Cancelled - the budget was released.'
                  : 'Nothing held yet; approval commits the estimate.'}
            </Text>
          </Card>
        </>
      ) : null}

      <SectionTitle>Lines</SectionTitle>
      <Card style={{ marginBottom: spacing.lg, gap: spacing.md }}>
        {pr.lines.map((l) => (
          <View key={l.id} style={{ flexDirection: 'row', gap: spacing.md }}>
            <Text style={{ color: c.subtle, fontSize: 13, width: 18 }}>{l.lineNumber}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 14 }}>{l.description}</Text>
              <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
                Qty {Number(l.quantity)}
                {l.estimatedUnitPrice
                  ? ` · ${formatMoney(l.estimatedUnitPrice, currency)} each`
                  : ''}
              </Text>
            </View>
          </View>
        ))}
      </Card>

      {actions.submit ? (
        <Button
          label={actions.submit}
          icon="send-outline"
          loading={busy === 'submit'}
          disabled={busy !== null}
          onPress={() => void run('submit', 'submit', {}, 'Submitted for approval')}
        />
      ) : null}

      {actions.decide ? (
        <View style={{ gap: spacing.md }}>
          <Button
            label="Approve"
            icon="checkmark-circle-outline"
            loading={busy === 'approve'}
            disabled={busy !== null}
            onPress={() =>
              void run('approve', 'decision', { decision: 'APPROVE' }, 'Request approved')
            }
          />
          <Field
            label="Reason (for a rejection)"
            placeholder="What should change?"
            maxLength={500}
            value={reason}
            onChangeText={setReason}
          />
          <Button
            label="Reject"
            variant="danger"
            loading={busy === 'reject'}
            disabled={busy !== null}
            onPress={() => void reject()}
          />
        </View>
      ) : null}

      {actions.ownRequest ? (
        <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>
          You raised this request - separation of duties means someone else must decide it.
        </Text>
      ) : null}

      {actions.convert ? (
        <View style={{ gap: spacing.md }}>
          {vendors.length > 0 ? (
            <ChipPicker
              label="Vendor"
              options={vendors}
              value={vendorId}
              onChange={setVendorId}
              allowNone
              noneLabel="Leave blank if a quote was awarded"
            />
          ) : null}
          <Button
            label="Convert to purchase order"
            icon="cube-outline"
            loading={busy === 'convert'}
            disabled={busy !== null}
            onPress={() => void convert()}
          />
        </View>
      ) : null}

      {actions.viewOrderId ? (
        <Button
          label="View the purchase order"
          variant="secondary"
          icon="cube-outline"
          onPress={() => router.push(`/purchase-order/${actions.viewOrderId}`)}
        />
      ) : null}

      {actions.note ? (
        <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>{actions.note}</Text>
      ) : null}
    </Screen>
  );
}
