import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { PERMISSIONS } from '@techpioasset/domain';
import { ChipPicker } from '../../src/components/chip-picker';
import { toast } from '../../src/components/toast';
import { problemMessage } from '../../src/lib/asset-admin';
import { formatMoney } from '../../src/lib/format';
import {
  buildPrPayload,
  emptyPrDraft,
  emptyPrLine,
  MAX_PR_LINES,
  prEstimate,
  validatePrDraft,
  type PrDraft,
  type PrLineDraft,
} from '../../src/lib/purchase-requests';
import { useSession } from '../../src/providers/session';
import { useTheme } from '../../src/theme';
import { Button, Card, EmptyState, Field, Screen, SectionTitle } from '../../src/components/ui';

/**
 * Raise a purchase request (v3.27) - the web's "New purchase request" form:
 * a reason, an optional cost centre, and the lines. It is saved as a draft and
 * opens on its own page, where Submit sends it to an approver.
 */
export default function NewPurchaseRequestScreen() {
  const { api, user } = useSession();
  const router = useRouter();
  const { c, spacing } = useTheme();
  const canCreate = user?.permissions.includes(PERMISSIONS.PROCUREMENT_PR_CREATE) ?? false;

  const [draft, setDraft] = useState<PrDraft>(emptyPrDraft);
  const [centres, setCentres] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canCreate) return;
    api
      .request<{ id: string; code: string; name: string }[]>(
        '/cost-centres?pageSize=100&activeOnly=true',
      )
      .then((rows) =>
        setCentres((rows ?? []).map((r) => ({ id: r.id, name: `${r.code} — ${r.name}` }))),
      )
      .catch(() => setCentres([]));
  }, [api, canCreate]);

  if (!canCreate) {
    return (
      <Screen>
        <EmptyState
          icon="lock-closed-outline"
          title="Not available"
          message="Your role cannot raise purchase requests."
        />
      </Screen>
    );
  }

  const setLine = (i: number, patch: Partial<PrLineDraft>) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)),
    }));
  const estimate = prEstimate(draft);

  async function save() {
    const problem = validatePrDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const created = await api.request<{ id: string }>('/procurement/requests', {
        method: 'POST',
        body: buildPrPayload(draft),
      });
      toast.success('Purchase request drafted', 'Check it, then press Submit for approval.');
      router.replace(`/purchase-request/${created.id}`);
    } catch (caught) {
      setError(
        problemMessage(caught, 'Could not save the request. Check the fields and try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen scroll>
      <Field
        label="Why is this needed?"
        placeholder="At least 10 characters - approvers read this first."
        multiline
        maxLength={2000}
        value={draft.justification}
        onChangeText={(v) => setDraft((d) => ({ ...d, justification: v }))}
      />

      {centres.length > 0 ? (
        <View style={{ marginBottom: spacing.lg }}>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>
            Charge to
          </Text>
          <ChipPicker
            label="Cost centre"
            options={centres}
            value={draft.costCentreId}
            onChange={(id) => setDraft((d) => ({ ...d, costCentreId: id }))}
            allowNone
            noneLabel="No cost centre"
          />
          <Text style={{ color: c.subtle, fontSize: 12, marginTop: 6, lineHeight: 17 }}>
            Charging a cost centre holds the estimate against its budget when the request is
            approved, and needs a unit price on every line.
          </Text>
        </View>
      ) : null}

      <SectionTitle>Lines</SectionTitle>
      {draft.lines.map((line, i) => (
        <Card key={i} style={{ marginBottom: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm }}>
            <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', flex: 1 }}>
              LINE {i + 1}
            </Text>
            {draft.lines.length > 1 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove line ${i + 1}`}
                hitSlop={10}
                onPress={() =>
                  setDraft((d) => ({ ...d, lines: d.lines.filter((_, idx) => idx !== i) }))
                }
              >
                <Ionicons name="trash-outline" size={18} color={c.muted} />
              </Pressable>
            ) : null}
          </View>
          <Field
            label="What to buy"
            placeholder="e.g. Docking station"
            maxLength={500}
            value={line.description}
            onChangeText={(v) => setLine(i, { description: v })}
          />
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <Field
                label="Quantity"
                keyboardType="number-pad"
                maxLength={7}
                value={line.quantity}
                onChangeText={(v) => setLine(i, { quantity: v.replace(/[^\d]/g, '') })}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="Unit price (optional)"
                placeholder="0.00"
                keyboardType="decimal-pad"
                maxLength={15}
                value={line.estimatedUnitPrice}
                onChangeText={(v) => setLine(i, { estimatedUnitPrice: v })}
              />
            </View>
          </View>
        </Card>
      ))}
      {draft.lines.length < MAX_PR_LINES ? (
        <Button
          label="Add a line"
          variant="secondary"
          icon="add"
          onPress={() => setDraft((d) => ({ ...d, lines: [...d.lines, emptyPrLine()] }))}
        />
      ) : null}

      <Card
        style={{
          marginVertical: spacing.lg,
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <Text style={{ color: c.muted, fontSize: 14 }}>Estimate</Text>
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
          {estimate === null ? '—' : formatMoney(estimate.toFixed(2), 'INR')}
        </Text>
      </Card>

      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: c.danger, fontSize: 13, marginBottom: spacing.md, lineHeight: 19 }}
        >
          {error}
        </Text>
      ) : null}
      <Button
        label="Save as draft"
        icon="save-outline"
        loading={busy}
        onPress={() => void save()}
      />
    </Screen>
  );
}
