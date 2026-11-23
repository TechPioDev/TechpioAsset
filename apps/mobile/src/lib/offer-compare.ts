import type { Tone } from '@techpioasset/ui-tokens';

/**
 * Comparing offers on the phone (v3.27) - the web's /catalogue/compare: pick
 * two to ten offers in one category, optionally say what is required, and see
 * every requirement against every offer with the reason. Internal only, like
 * the web: a supplier never sees how a competitor's offer scored.
 */

export const MAX_COMPARE = 10;

export interface CompareSelection {
  categoryId: string | null;
  ids: string[];
}

export const emptySelection = (): CompareSelection => ({ categoryId: null, ids: [] });

/**
 * Add or remove one offer. The comparison scores one category's questions, so
 * the first pick fixes the category; an offer from another one is refused
 * (returned unchanged) rather than silently starting over.
 */
export function toggleCompare(
  sel: CompareSelection,
  offer: { id: string; categoryId: string },
): CompareSelection {
  if (sel.ids.includes(offer.id)) {
    const ids = sel.ids.filter((i) => i !== offer.id);
    return { categoryId: ids.length ? sel.categoryId : null, ids };
  }
  if (sel.categoryId && sel.categoryId !== offer.categoryId) return sel;
  if (sel.ids.length >= MAX_COMPARE) return sel;
  return { categoryId: offer.categoryId, ids: [...sel.ids, offer.id] };
}

export const canPick = (sel: CompareSelection, offer: { id: string; categoryId: string }) =>
  sel.ids.includes(offer.id) ||
  ((!sel.categoryId || sel.categoryId === offer.categoryId) && sel.ids.length < MAX_COMPARE);

export function compareBarText(sel: CompareSelection): string {
  if (sel.ids.length === 0) return '';
  if (sel.ids.length === 1) return '1 selected - pick at least one more in the same category';
  return `${sel.ids.length} selected to compare`;
}

export function compareHref(sel: CompareSelection): string | null {
  if (sel.ids.length < 2 || !sel.categoryId) return null;
  return `/offer-compare?categoryId=${encodeURIComponent(sel.categoryId)}&ids=${sel.ids.map(encodeURIComponent).join(',')}`;
}

// ── the result ──────────────────────────────────────────────────────────────

export type Outcome = 'PASS' | 'PARTIAL' | 'FAIL';

export const OUTCOME_TONE: Record<Outcome, Tone> = {
  PASS: 'success',
  PARTIAL: 'warning',
  FAIL: 'critical',
};
export const OUTCOME_LABEL: Record<Outcome, string> = {
  PASS: 'Meets',
  PARTIAL: 'Partly',
  FAIL: 'Does not meet',
};

export interface SpecField {
  key: string;
  label: string;
  dataType: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'ENUM';
  unit: string | null;
  intent: 'AT_LEAST' | 'AT_MOST' | 'EXACTLY' | null;
  options?: string[];
}

export interface ComparedOffer {
  id: string;
  vendorName: string;
  name: string;
  brand: string | null;
  model: string | null;
  currency: string;
  landedCost: number;
  availableQuantity: number;
  leadTimeDays: number | null;
  warrantyMonths: number | null;
  comparison: {
    fields: {
      key: string;
      label: string;
      required: string;
      offered: string | null;
      outcome: Outcome;
      reason: string;
      mandatory: boolean;
    }[];
    passed: number;
    partial: number;
    failed: number;
    meetsMandatory: boolean;
  };
}

export interface CompareResult {
  categoryId: string;
  fields: SpecField[];
  offers: ComparedOffer[];
}

/** "3 met · 1 partly · 0 not met" - the line under each offer. */
export const scoreLine = (c: ComparedOffer['comparison']) =>
  `${c.passed} met · ${c.partial} partly · ${c.failed} not met`;

// ── what is required ────────────────────────────────────────────────────────

export interface Requirement {
  key: string;
  value: string;
  mandatory: boolean;
}

/** How a field reads as a question: "RAM (GB), at least". */
export function fieldPrompt(f: SpecField): string {
  const unit = f.unit ? ` (${f.unit})` : '';
  const intent = f.intent === 'AT_LEAST' ? ', at least' : f.intent === 'AT_MOST' ? ', at most' : '';
  return `${f.label}${unit}${intent}`;
}

/** Requirements worth sending: a known field with a value, each field once. */
export function appliedRequirements(
  reqs: readonly Requirement[],
  fields: readonly SpecField[],
): Requirement[] {
  const known = new Set(fields.map((f) => f.key));
  const seen = new Set<string>();
  const out: Requirement[] = [];
  for (const r of reqs) {
    const value = r.value.trim();
    if (!known.has(r.key) || !value || seen.has(r.key)) continue;
    seen.add(r.key);
    out.push({ key: r.key, value, mandatory: r.mandatory });
  }
  return out;
}
