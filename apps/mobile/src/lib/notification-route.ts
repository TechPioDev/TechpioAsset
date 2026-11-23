import { pushActionRoute, pushFallbackRoute } from '@techpioasset/domain';

/**
 * Where tapping a notification should take you on the phone (v2.55).
 *
 * The server writes one link per notification, and it is the web app's path:
 * `/catalogue/abc`, `/requests/xyz`. The phone's screens are named differently -
 * `/offer/abc`, `/request/xyz` - so the link has to be translated before it can
 * be followed.
 *
 * Before this, nothing followed it at all. Tapping a push opened the app on
 * whichever screen it was last left on, which for a supplier told that an offer
 * was rejected meant hunting for the offer to find out why.
 *
 * Returns null for a link with no phone equivalent - an invite, a password
 * reset - rather than guessing. Opening the app is still better than landing
 * on a screen that says "not found".
 */

/** Web collection -> [phone list route, phone detail route prefix]. */
const ROUTES: Readonly<Record<string, readonly [string, string | null]>> = {
  catalogue: ['/(tabs)/catalogue', '/offer'],
  requests: ['/(tabs)/requests', '/request'],
  assets: ['/(tabs)/assets', '/asset'],
  licenses: ['/licenses', '/license'],
  people: ['/people', '/person'],
  maintenance: ['/maintenance', '/work-order'],
  inventory: ['/(tabs)/inventory', null],
  // v3.27 - /procurement alone is the web's request list; orders and requests
  // underneath it are routed by PROCUREMENT below.
  procurement: ['/purchase-requests', null],
  budgets: ['/budgets', null],
  discovery: ['/laptop-agents', null],
  invoices: ['/invoices', '/invoice'],
};

/** Whole web paths with their own phone screen that the table above cannot express. */
const EXACT: Readonly<Record<string, string>> = {
  '/people/invitations': '/people-invitations',
  '/settings/security': '/settings/security',
};

/** v3.27 - the web nests these under /procurement; the phone has a screen for each. */
const PROCUREMENT: Readonly<Record<string, readonly [string, string]>> = {
  requests: ['/purchase-requests', '/purchase-request'],
  orders: ['/purchase-orders', '/purchase-order'],
};

/** Ids look like cuids; anything with a dot or a nested segment is not one. */
const ID = /^[A-Za-z0-9_-]+$/;

export function notificationRoute(linkPath: unknown): string | null {
  if (typeof linkPath !== 'string') return null;

  // Drop any query or fragment: the phone's screens take the id, not the web's
  // filters, and carrying them across would pass parameters nothing reads.
  const path = linkPath.split(/[?#]/)[0]!.trim();
  if (!path.startsWith('/')) return null;
  const exact = EXACT[path.replace(/\/+$/, '')];
  if (exact) return exact;

  const [collection, id, ...rest] = path.slice(1).split('/').filter(Boolean);
  if (!collection) return null;
  if (collection === 'procurement' && id && PROCUREMENT[id]) {
    const [list, detail] = PROCUREMENT[id];
    const [recordId, ...more] = rest;
    if (!recordId || more.length > 0 || !ID.test(recordId) || recordId === 'new') return list;
    return `${detail}/${recordId}`;
  }

  const route = ROUTES[collection];
  if (!route) return null;
  const [list, detail] = route;

  // `/catalogue` alone, or a web sub-page such as `/catalogue/import` that the
  // phone does not have: the list is the honest nearest place.
  if (!id || rest.length > 0 || !detail || !ID.test(id)) return list;

  // A few web collections use named sub-pages that are not ids. Sending those
  // to the detail screen would ask for a record called "new".
  if (['new', 'import', 'compare', 'company', 'invitations', 'edit'].includes(id)) return list;

  return `${detail}/${id}`;
}

/**
 * Where a tap on a push leads, button or not (v2.78).
 *
 * A button (Approve, Reject, Confirm receipt) goes to the screen that offers
 * that action, asked to open it. A tap on the notification itself follows its
 * web link as before, and when that link has no phone screen - "assigned to
 * you" points at the web's My assets page - the asset or request the push
 * names is the better landing than nowhere.
 */
export function notificationTarget(
  actionIdentifier: string | null | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
): string | null {
  return (
    pushActionRoute(actionIdentifier, data) ??
    notificationRoute(data?.linkPath) ??
    pushFallbackRoute(data)
  );
}
