import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { PERMISSIONS } from '@techpioasset/domain';
import { ChipPicker } from '../../src/components/chip-picker';
import { toast } from '../../src/components/toast';
import { problemMessage, todayIso } from '../../src/lib/asset-admin';
import {
  buildLicensePayload,
  emptyLicenseDraft,
  LICENSE_FAMILIES,
  LICENSE_UNIT_OPTIONS,
  SUBSCRIPTION_TYPES,
  validateLicenseDraft,
  type LicenseDraft,
} from '../../src/lib/license-entry';
import { useSession } from '../../src/providers/session';
import { useTheme } from '../../src/theme';
import { Button, Card, EmptyState, Field, Screen, SectionTitle } from '../../src/components/ui';

/**
 * Register a licence (v3.27) - the web's /licenses/new form on the phone. The
 * cost fields appear only for someone allowed to see licence cost, as on the
 * web; the server refuses cost from anyone else regardless.
 */
export default function NewLicenseScreen() {
  const { api, user } = useSession();
  const router = useRouter();
  const { c, spacing } = useTheme();
  const can = (p: string) => user?.permissions.includes(p) ?? false;
  const canCreate = can(PERMISSIONS.LICENSES_CREATE);
  const canSeeCost = can(PERMISSIONS.LICENSES_COST_READ);

  const [draft, setDraft] = useState<LicenseDraft>(() => emptyLicenseDraft(todayIso()));
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof LicenseDraft>(key: K, value: LicenseDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  useEffect(() => {
    if (!canCreate) return;
    api
      .request<{ id: string; name: string }[]>('/vendors?pageSize=100')
      .then((rows) => setVendors(rows ?? []))
      .catch(() => setVendors([]));
  }, [api, canCreate]);

  if (!canCreate) {
    return (
      <Screen>
        <EmptyState
          icon="lock-closed-outline"
          title="Not available"
          message="You need the Create licences permission."
        />
      </Screen>
    );
  }

  async function save() {
    const problem = validateLicenseDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const created = await api.request<{ id: string }>('/licenses', {
        method: 'POST',
        body: buildLicensePayload(draft, canSeeCost),
      });
      toast.success('Licence registered');
      router.replace(`/license/${created.id}`);
    } catch (caught) {
      setError(
        problemMessage(caught, 'Could not register the licence. Check the fields and try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  const label = (text: string) => (
    <Text style={{ color: c.text, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>{text}</Text>
  );
  const picker = <T extends { id: string; name: string }>(
    title: string,
    options: readonly T[],
    value: string,
    onChange: (v: string) => void,
  ) => (
    <View style={{ marginBottom: spacing.lg }}>
      {label(title)}
      <ChipPicker label={title} options={[...options]} value={value} onChange={onChange} />
    </View>
  );

  return (
    <Screen scroll>
      <SectionTitle>Licence</SectionTitle>
      <Field
        label="Name"
        placeholder="e.g. Microsoft 365 Business"
        maxLength={200}
        value={draft.name}
        onChangeText={(v) => set('name', v)}
      />
      <Field
        label="Edition (optional)"
        placeholder="e.g. E3"
        maxLength={120}
        value={draft.edition}
        onChangeText={(v) => set('edition', v)}
      />
      {picker('Kind', LICENSE_FAMILIES, draft.family, (v) => set('family', v))}
      {picker('Type', SUBSCRIPTION_TYPES, draft.subscriptionType, (v) =>
        set('subscriptionType', v),
      )}
      {vendors.length > 0 ? (
        <View style={{ marginBottom: spacing.lg }}>
          {label('Vendor')}
          <ChipPicker
            label="Vendor"
            options={vendors}
            value={draft.vendorId}
            onChange={(v) => set('vendorId', v)}
            allowNone
            noneLabel="No vendor"
          />
        </View>
      ) : null}

      <SectionTitle>Dates</SectionTitle>
      <Field
        label="Purchase date (YYYY-MM-DD)"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        value={draft.purchaseDate}
        onChangeText={(v) => set('purchaseDate', v)}
      />
      <Field
        label={
          draft.subscriptionType === 'PERPETUAL'
            ? 'Expiry date (optional)'
            : 'Expiry date (YYYY-MM-DD)'
        }
        placeholder="YYYY-MM-DD"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        value={draft.expiryDate}
        onChangeText={(v) => set('expiryDate', v)}
      />
      <Card
        style={{
          marginBottom: spacing.lg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text style={{ color: c.text, fontSize: 14 }}>Renews automatically</Text>
        <Switch
          value={draft.autoRenewal}
          onValueChange={(v) => set('autoRenewal', v)}
          accessibilityLabel="Renews automatically"
        />
      </Card>

      <SectionTitle>Seats</SectionTitle>
      <Field
        label="Seats purchased"
        keyboardType="number-pad"
        maxLength={7}
        value={draft.seatsPurchased}
        onChangeText={(v) => set('seatsPurchased', v.replace(/[^\d]/g, ''))}
      />
      {picker('Assigned', LICENSE_UNIT_OPTIONS, draft.unitOfAssignment, (v) =>
        set('unitOfAssignment', v),
      )}

      {canSeeCost ? (
        <>
          <SectionTitle>Cost</SectionTitle>
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <View style={{ flex: 2 }}>
              <Field
                label="Amount (optional)"
                placeholder="0.00"
                keyboardType="decimal-pad"
                maxLength={15}
                value={draft.costAmount}
                onChangeText={(v) => set('costAmount', v)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="Currency"
                autoCapitalize="characters"
                maxLength={3}
                value={draft.costCurrency}
                onChangeText={(v) => set('costCurrency', v.toUpperCase())}
              />
            </View>
          </View>
        </>
      ) : null}

      <Field
        label="Notes (optional)"
        multiline
        maxLength={2000}
        value={draft.notes}
        onChangeText={(v) => set('notes', v)}
      />

      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: c.danger, fontSize: 13, marginBottom: spacing.md, lineHeight: 19 }}
        >
          {error}
        </Text>
      ) : null}
      <Button
        label="Register licence"
        icon="ribbon-outline"
        loading={busy}
        onPress={() => void save()}
      />
    </Screen>
  );
}
