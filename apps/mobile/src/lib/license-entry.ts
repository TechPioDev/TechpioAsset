/**
 * Registering a licence on the phone (v3.27) - the web's /licenses/new form,
 * sending the same POST /licenses body. Free of React so the rules are tested.
 */

export const LICENSE_FAMILIES = [
  { id: 'PRODUCTIVITY_SUITE', name: 'Productivity suite' },
  { id: 'OPERATING_SYSTEM', name: 'Operating system' },
  { id: 'SECURITY', name: 'Security' },
  { id: 'DEVELOPER_TOOLS', name: 'Developer tools' },
  { id: 'DESIGN_CREATIVE', name: 'Design & creative' },
  { id: 'SAAS', name: 'SaaS' },
  { id: 'DATABASE_SERVER', name: 'Database / server' },
  { id: 'OTHER', name: 'Other' },
] as const;

export const SUBSCRIPTION_TYPES = [
  { id: 'SUBSCRIPTION', name: 'Subscription' },
  { id: 'PERPETUAL', name: 'Perpetual' },
  { id: 'OEM', name: 'OEM' },
  { id: 'VOLUME', name: 'Volume' },
  { id: 'OPEN', name: 'Open' },
] as const;

export const LICENSE_UNIT_OPTIONS = [
  { id: 'USER', name: 'Per person' },
  { id: 'DEVICE', name: 'Per device' },
] as const;

export interface LicenseDraft {
  name: string;
  family: string;
  subscriptionType: string;
  edition: string;
  vendorId: string;
  purchaseDate: string;
  expiryDate: string;
  autoRenewal: boolean;
  seatsPurchased: string;
  unitOfAssignment: string;
  costAmount: string;
  costCurrency: string;
  notes: string;
}

/** INR is the home currency; a company with another base currency passes it. */
export const emptyLicenseDraft = (today: string, currency = 'INR'): LicenseDraft => ({
  name: '',
  family: 'SAAS',
  subscriptionType: 'SUBSCRIPTION',
  edition: '',
  vendorId: '',
  purchaseDate: today,
  expiryDate: '',
  autoRenewal: false,
  seatsPurchased: '10',
  unitOfAssignment: 'USER',
  costAmount: '',
  costCurrency: currency,
  notes: '',
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const validDate = (v: string) =>
  DATE.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

export function validateLicenseDraft(d: LicenseDraft): string | null {
  if (d.name.trim().length < 2) return 'Name the licence.';
  if (!validDate(d.purchaseDate)) return 'Purchase date must be a date, YYYY-MM-DD.';
  if (d.subscriptionType !== 'PERPETUAL' && !d.expiryDate.trim()) {
    return 'A licence that is not perpetual needs an expiry date.';
  }
  if (d.expiryDate.trim()) {
    if (!validDate(d.expiryDate.trim())) return 'Expiry date must be a date, YYYY-MM-DD.';
    if (d.expiryDate.trim() < d.purchaseDate) return 'The expiry date is before the purchase date.';
  }
  const seats = Number(d.seatsPurchased);
  if (!/^\d+$/.test(d.seatsPurchased) || seats > 1_000_000) return 'Seats must be a whole number.';
  if (d.costAmount.trim() && !MONEY.test(d.costAmount.trim()))
    return 'Cost must be a number, e.g. 45000 or 1499.50.';
  return null;
}

/**
 * The POST /licenses body. Cost is sent only by someone allowed to see cost -
 * the same rule the web form follows; the server enforces it too.
 */
export function buildLicensePayload(d: LicenseDraft, canSeeCost: boolean) {
  return {
    name: d.name.trim(),
    family: d.family,
    subscriptionType: d.subscriptionType,
    edition: d.edition.trim() || null,
    vendorId: d.vendorId || null,
    purchaseDate: d.purchaseDate,
    expiryDate: d.expiryDate.trim() || null,
    autoRenewal: d.autoRenewal,
    seatsPurchased: Number(d.seatsPurchased),
    unitOfAssignment: d.unitOfAssignment,
    ...(canSeeCost && d.costAmount.trim()
      ? { costAmount: d.costAmount.trim(), costCurrency: d.costCurrency }
      : {}),
    notes: d.notes.trim() || null,
  };
}
