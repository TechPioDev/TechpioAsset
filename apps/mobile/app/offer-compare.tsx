import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { TONE_PALETTE_DARK, TONE_PALETTE_LIGHT } from '@techpioasset/ui-tokens';
import { ChipPicker } from '../src/components/chip-picker';
import { problemMessage } from '../src/lib/asset-admin';
import { formatMoney } from '../src/lib/format';
import {
  appliedRequirements,
  fieldPrompt,
  OUTCOME_LABEL,
  OUTCOME_TONE,
  scoreLine,
  type CompareResult,
  type Requirement,
} from '../src/lib/offer-compare';
import { useSession } from '../src/providers/session';
import { useTheme } from '../src/theme';
import {
  Button,
  Card,
  DetailSkeleton,
  EmptyState,
  Field,
  Screen,
  SectionTitle,
  StatusPill,
} from '../src/components/ui';

/**
 * Comparing offers (v3.27) - the web's /catalogue/compare on the phone. The
 * server ranks them; every offer stays on screen with every requirement and
 * the reason, because the one the cheap option fails is usually the point.
 */
export default function OfferCompareScreen() {
  const { categoryId, ids } = useLocalSearchParams<{ categoryId: string; ids: string }>();
  const { api } = useSession();
  const router = useRouter();
  const { c, scheme, spacing } = useTheme();
  const palette = scheme === 'dark' ? TONE_PALETTE_DARK : TONE_PALETTE_LIGHT;
  const offerIds = (ids ?? '').split(',').filter(Boolean);

  const [result, setResult] = useState<CompareResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reqs, setReqs] = useState<Requirement[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  const run = useCallback(
    async (requirements: Requirement[]) => {
      setBusy(true);
      try {
        setResult(
          await api.request<CompareResult>('/vendor-products/compare', {
            method: 'POST',
            body: { categoryId, vendorProductIds: offerIds, requirements },
          }),
        );
        setFailed(null);
      } catch (caught) {
        setFailed(problemMessage(caught, 'Could not compare these offers.'));
      } finally {
        setBusy(false);
      }
    },
    // offerIds is rebuilt from the ids string each render; ids is the stable input.
    [api, categoryId, ids],
  );
  // A plain side-by-side is already useful, so it runs on arrival.
  useEffect(() => void run([]), [run]);

  if (offerIds.length < 2 || !categoryId) {
    return (
      <Screen>
        <EmptyState
          icon="git-compare-outline"
          title="Pick two or more offers"
          message="Choose offers in one category on the catalogue, then press Compare."
        />
      </Screen>
    );
  }
  if (failed && !result) {
    return (
      <Screen>
        <EmptyState icon="alert-circle-outline" title="Could not compare" message={failed} />
      </Screen>
    );
  }
  if (!result) return <DetailSkeleton />;

  const fields = result.fields;
  const setReq = (i: number, patch: Partial<Requirement>) =>
    setReqs((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  return (
    <Screen scroll>
      <SectionTitle>What you need</SectionTitle>
      {fields.length === 0 ? (
        <Card style={{ marginBottom: spacing.lg }}>
          <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>
            This category has no specification questions yet, so the offers are compared on price,
            stock and lead time.
          </Text>
        </Card>
      ) : (
        <>
          {reqs.map((r, i) => {
            const field = fields.find((f) => f.key === r.key);
            return (
              <Card key={i} style={{ marginBottom: spacing.md }}>
                <View
                  style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm }}
                >
                  <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', flex: 1 }}>
                    REQUIREMENT {i + 1}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove requirement ${i + 1}`}
                    hitSlop={10}
                    onPress={() => setReqs((rs) => rs.filter((_, idx) => idx !== i))}
                  >
                    <Ionicons name="trash-outline" size={18} color={c.muted} />
                  </Pressable>
                </View>
                <ChipPicker
                  label="Specification"
                  options={fields.map((f) => ({ id: f.key, name: f.label }))}
                  value={r.key}
                  onChange={(key) => setReq(i, { key, value: '' })}
                />
                {field ? (
                  <View style={{ marginTop: spacing.md }}>
                    {field.dataType === 'ENUM' || field.dataType === 'BOOLEAN' ? (
                      <ChipPicker
                        label={fieldPrompt(field)}
                        options={(field.dataType === 'BOOLEAN'
                          ? ['Yes', 'No']
                          : (field.options ?? [])
                        ).map((o) => ({
                          id: field.dataType === 'BOOLEAN' ? String(o === 'Yes') : o,
                          name: o,
                        }))}
                        value={r.value}
                        onChange={(value) => setReq(i, { value })}
                      />
                    ) : (
                      <Field
                        label={fieldPrompt(field)}
                        keyboardType={field.dataType === 'NUMBER' ? 'decimal-pad' : 'default'}
                        maxLength={200}
                        value={r.value}
                        onChangeText={(value) => setReq(i, { value })}
                      />
                    )}
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: spacing.sm,
                      }}
                    >
                      <Text style={{ color: c.text, fontSize: 13 }}>Must have</Text>
                      <Switch
                        value={r.mandatory}
                        onValueChange={(mandatory) => setReq(i, { mandatory })}
                        accessibilityLabel="Must have"
                      />
                    </View>
                  </View>
                ) : null}
              </Card>
            );
          })}
          <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg }}>
            <View style={{ flex: 1 }}>
              <Button
                label="Add requirement"
                variant="secondary"
                icon="add"
                onPress={() =>
                  setReqs((rs) => [...rs, { key: fields[0]!.key, value: '', mandatory: false }])
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Compare"
                icon="git-compare-outline"
                loading={busy}
                onPress={() => void run(appliedRequirements(reqs, fields))}
              />
            </View>
          </View>
        </>
      )}

      <SectionTitle>Ranked</SectionTitle>
      {result.offers.map((o, rank) => {
        const expanded = open === o.id;
        return (
          <Card key={o.id} style={{ marginBottom: spacing.md }}>
            <Pressable
              onPress={() => setOpen(expanded ? null : o.id)}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <Text
                  style={{
                    color: rank === 0 ? c.brand : c.subtle,
                    fontSize: 18,
                    fontWeight: '800',
                    width: 24,
                  }}
                >
                  {rank + 1}
                </Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{ color: c.text, fontWeight: '700', fontSize: 15 }}
                    numberOfLines={1}
                  >
                    {o.name}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                    {[o.vendorName, o.brand, o.model].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Ionicons
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={c.subtle}
                />
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: spacing.sm,
                  marginLeft: 24 + spacing.md,
                }}
              >
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
                  {formatMoney(o.landedCost.toFixed(2), o.currency)}
                </Text>
                {fields.length > 0 && reqs.length > 0 ? (
                  <StatusPill
                    label={
                      o.comparison.meetsMandatory ? 'Meets every must-have' : 'Misses a must-have'
                    }
                    bg={palette[o.comparison.meetsMandatory ? 'success' : 'critical'].bg}
                    fg={palette[o.comparison.meetsMandatory ? 'success' : 'critical'].fg}
                  />
                ) : null}
              </View>
              <Text
                style={{ color: c.subtle, fontSize: 12, marginTop: 4, marginLeft: 24 + spacing.md }}
              >
                {[
                  `${o.availableQuantity} available`,
                  o.leadTimeDays != null ? `${o.leadTimeDays} days to deliver` : null,
                  o.warrantyMonths != null ? `${o.warrantyMonths} months warranty` : null,
                  o.comparison.fields.length ? scoreLine(o.comparison) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </Pressable>
            {expanded ? (
              <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                {o.comparison.fields.length === 0 ? (
                  <Text style={{ color: c.muted, fontSize: 13 }}>
                    Add a requirement above to see how this offer measures up.
                  </Text>
                ) : (
                  o.comparison.fields.map((f) => {
                    const tone = palette[OUTCOME_TONE[f.outcome]];
                    return (
                      <View
                        key={f.key}
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: c.border,
                          paddingTop: spacing.sm,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <Text style={{ color: c.text, fontSize: 13, fontWeight: '600', flex: 1 }}>
                            {f.label}
                            {f.mandatory ? ' (must have)' : ''}
                          </Text>
                          <StatusPill label={OUTCOME_LABEL[f.outcome]} bg={tone.bg} fg={tone.fg} />
                        </View>
                        <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
                          Needs {f.required} · offers {f.offered ?? 'not stated'}
                        </Text>
                        <Text
                          style={{ color: c.subtle, fontSize: 12, marginTop: 2, lineHeight: 17 }}
                        >
                          {f.reason}
                        </Text>
                      </View>
                    );
                  })
                )}
                <Button
                  label="Open this offer"
                  variant="ghost"
                  icon="open-outline"
                  onPress={() => router.push(`/offer/${o.id}`)}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
      {failed ? (
        <Text style={{ color: c.danger, fontSize: 13, marginTop: spacing.sm }}>{failed}</Text>
      ) : null}
    </Screen>
  );
}
