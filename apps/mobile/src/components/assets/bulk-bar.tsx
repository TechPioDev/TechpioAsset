import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import {
  bulkReturnOutcome,
  returnableIds,
  type AssetCondition,
  type AssetStatus,
  type BulkActionResult,
} from '@techpioasset/domain';
import { ASSET_STATUS_TOKENS } from '@techpioasset/ui-tokens';
import { useSession } from '../../providers/session';
import { useTheme } from '../../theme';
import { problemMessage } from '../../lib/asset-admin';
import {
  bulkOutcome,
  bulkStatusOptions,
  DESTRUCTIVE_STATUSES,
  type BulkGates,
} from '../../lib/bulk-assets';
import { ChipPicker } from '../chip-picker';
import { confirm } from '../confirm';
import { toast } from '../toast';
import { Button, Field } from '../ui';

const CONDITIONS: { id: AssetCondition; name: string }[] = [
  { id: 'NEW', name: 'New' },
  { id: 'GOOD', name: 'Good' },
  { id: 'FAIR', name: 'Fair' },
  { id: 'POOR', name: 'Poor' },
  { id: 'DAMAGED', name: 'Damaged' },
];
/** Where a return can land - the single Record return's choices. */
const RETURN_TO: AssetStatus[] = ['AVAILABLE', 'IN_STORAGE', 'UNDER_REPAIR', 'DAMAGED', 'RETIRED'];
const statusName = (s: AssetStatus) => ASSET_STATUS_TOKENS[s]?.label ?? s;

interface Row {
  id: string;
  status: AssetStatus;
  assignedUser: unknown;
}

/**
 * The selection bar on the Assets list (v3.27): Record return, Set status,
 * Delete - the three bulk actions the web list has, on the same endpoints.
 */
export function BulkBar({
  rows,
  selected,
  gates,
  onCancel,
  onDone,
}: {
  rows: readonly Row[];
  selected: readonly string[];
  gates: BulkGates;
  onCancel: () => void;
  /** Clears the selection and reloads the list. */
  onDone: () => void;
}) {
  const { api } = useSession();
  const { c, spacing, radius } = useTheme();
  const [sheet, setSheet] = useState<'return' | 'status' | null>(null);
  const [busy, setBusy] = useState(false);
  const [condition, setCondition] = useState<AssetCondition>('GOOD');
  const [resulting, setResulting] = useState<AssetStatus>('AVAILABLE');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState('');

  const held = returnableIds(rows, new Set(selected));
  const options = bulkStatusOptions(rows, selected);
  const n = selected.length;

  const report = (t: { tone: 'success' | 'error' | 'info'; message: string }) =>
    t.tone === 'error' ? toast.error(t.message) : toast.success(t.message);

  async function post(path: string, body: object): Promise<BulkActionResult | null> {
    setBusy(true);
    try {
      return await api.request<BulkActionResult>(path, { method: 'POST', body });
    } catch (caught) {
      toast.error(problemMessage(caught, 'That did not go through. Try again.'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function doReturn() {
    const result = await post('/assets/bulk/return', {
      ids: held,
      conditionIn: condition,
      resultingStatus: resulting,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    if (!result) return;
    report(bulkReturnOutcome(result, statusName(resulting)));
    setSheet(null);
    onDone();
  }

  async function doStatus() {
    if (!status) return;
    const to = status as AssetStatus;
    if (DESTRUCTIVE_STATUSES.has(to)) {
      const ok = await confirm({
        title: `Set ${n} asset${n === 1 ? '' : 's'} to ${statusName(to)}?`,
        message:
          'This changes each asset’s lifecycle status. Assets where the change is not valid are skipped.',
        confirmLabel: statusName(to),
        destructive: true,
      });
      if (!ok) return;
    }
    const result = await post('/assets/bulk/status', { ids: selected, status: to });
    if (!result) return;
    report(
      bulkOutcome(
        result,
        (k) => `${k} asset${k === 1 ? '' : 's'} set to ${statusName(to)}`,
        `None changed to ${statusName(to)}.`,
      ),
    );
    setSheet(null);
    onDone();
  }

  async function doDelete() {
    const ok = await confirm({
      title: `Delete ${n} asset record${n === 1 ? '' : 's'}?`,
      message:
        'Only for records that should never have existed - import mistakes and duplicates. A device that really reached the end of its life goes through disposal instead. History is kept, and tags and serials become free again.',
      confirmLabel: `Delete ${n}`,
      destructive: true,
    });
    if (!ok) return;
    const result = await post('/assets/bulk/delete', {
      ids: selected,
      reason: 'Deleted from the asset list on the phone',
    });
    if (!result) return;
    report(
      bulkOutcome(
        result,
        (k) => `${k} record${k === 1 ? '' : 's'} deleted. History is kept.`,
        'Nothing was deleted.',
      ),
    );
    onDone();
  }

  const sheetFrame = (title: string, subtitle: string, body: React.ReactNode) => (
    <Modal visible animationType="slide" transparent onRequestClose={() => setSheet(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.45)', justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: c.background,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            maxHeight: '92%',
            paddingBottom: spacing.xl,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              padding: spacing.lg,
              borderBottomWidth: 1,
              borderBottomColor: c.border,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{title}</Text>
              <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>{subtitle}</Text>
            </View>
            <Pressable onPress={() => setSheet(null)} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={c.muted} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
            keyboardShouldPersistTaps="handled"
          >
            {body}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );

  const label = (t: string) => (
    <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>{t}</Text>
  );

  return (
    <>
      <View
        style={{
          position: 'absolute',
          left: spacing.lg,
          right: spacing.lg,
          bottom: spacing.lg,
          backgroundColor: c.surface,
          borderColor: c.brand,
          borderWidth: 1,
          borderRadius: radius.md,
          padding: spacing.md,
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '700', flex: 1 }}>
            {n} selected
          </Text>
          <Pressable
            onPress={onCancel}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Stop selecting"
          >
            <Text style={{ color: c.brand, fontSize: 14, fontWeight: '700' }}>Cancel</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {gates.returns && held.length > 0 ? (
            <View style={{ flexGrow: 1 }}>
              <Button
                label={`Return (${held.length})`}
                variant="secondary"
                icon="arrow-undo-outline"
                disabled={busy}
                onPress={() => setSheet('return')}
              />
            </View>
          ) : null}
          {gates.status ? (
            <View style={{ flexGrow: 1 }}>
              <Button
                label="Set status"
                variant="secondary"
                icon="swap-horizontal-outline"
                disabled={busy || options.length === 0 || n === 0}
                onPress={() => setSheet('status')}
              />
            </View>
          ) : null}
          {gates.remove ? (
            <View style={{ flexGrow: 1 }}>
              <Button
                label="Delete"
                variant="danger"
                icon="trash-outline"
                disabled={busy || n === 0}
                onPress={() => void doDelete()}
              />
            </View>
          ) : null}
        </View>
      </View>

      {sheet === 'return'
        ? sheetFrame(
            `Record return for ${held.length} asset${held.length === 1 ? '' : 's'}`,
            'Each is taken back from whoever holds it. Selected assets nobody holds are left alone.',
            <>
              {label('Condition they came back in')}
              <ChipPicker
                label="Condition"
                options={CONDITIONS}
                value={condition}
                onChange={(v) => setCondition(v as AssetCondition)}
              />
              {label('Where they go next')}
              <ChipPicker
                label="Where they go next"
                options={RETURN_TO.map((s) => ({ id: s, name: statusName(s) }))}
                value={resulting}
                onChange={(v) => setResulting(v as AssetStatus)}
              />
              <Field
                label="Note (optional, recorded on every return)"
                placeholder="Collected from the leaver's desk…"
                maxLength={2000}
                value={notes}
                onChangeText={setNotes}
              />
              <Button
                label={`Return ${held.length} asset${held.length === 1 ? '' : 's'}`}
                icon="arrow-undo-outline"
                loading={busy}
                onPress={() => void doReturn()}
              />
            </>,
          )
        : null}

      {sheet === 'status'
        ? sheetFrame(
            `Set status for ${n} asset${n === 1 ? '' : 's'}`,
            'Only statuses at least one selected asset can move to are offered.',
            <>
              <ChipPicker
                label="New status"
                options={options.map((s) => ({ id: s, name: statusName(s) }))}
                value={status}
                onChange={setStatus}
              />
              <Button
                label={status ? `Set to ${statusName(status as AssetStatus)}` : 'Choose a status'}
                disabled={!status}
                loading={busy}
                onPress={() => void doStatus()}
              />
            </>,
          )
        : null}
    </>
  );
}
