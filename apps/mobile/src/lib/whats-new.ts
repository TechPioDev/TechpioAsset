/**
 * "What's new" after an update (Phase 5, v2.81 / app 0.3.36).
 *
 * People install a new APK because the banner asked them to, and then have no
 * idea what changed - so the buttons that appeared on their notifications last
 * week went unnoticed. This is the short list shown once, after an update, of
 * what they can now do. Written for the person holding the phone: what they
 * will see, not how it was built.
 *
 * Newest first. Only versions worth telling someone about are listed; a
 * release with nothing visible simply has no entry and shows nothing.
 */
export interface ReleaseNotes {
  version: string;
  items: { icon: string; title: string; body: string }[];
}

export const WHATS_NEW: readonly ReleaseNotes[] = [
  {
    version: '0.3.49',
    items: [
      {
        icon: 'calendar-outline',
        title: 'Change or remove a return date',
        body: 'An asset that is out shows when it is due back. Tap Change on its Custody card to move the date, or remove it if the person keeps the item.',
      },
      {
        icon: 'notifications-off-outline',
        title: 'Fewer overdue reminders',
        body: 'A late return is still reminded every day for the first week, then once a week instead of every day.',
      },
    ],
  },
  {
    version: '0.3.48',
    items: [
      {
        icon: 'cart-outline',
        title: 'Purchase requests',
        body: 'Raise one, approve or reject it, and turn an approved one into a purchase order - from Menu, Buying & stock.',
      },
      {
        icon: 'checkbox-outline',
        title: 'Act on several assets at once',
        body: 'Press and hold an asset, or tap Select, then record a return, change the status or delete them together.',
      },
      {
        icon: 'git-compare-outline',
        title: 'Compare offers',
        body: 'Tick two or more offers in one category on the Catalogue and press Compare to see every requirement against every offer.',
      },
      {
        icon: 'laptop-outline',
        title: 'Laptop agents and budgets',
        body: 'See which laptops are online and ask one for fresh details, and how much of each budget is already committed.',
      },
      {
        icon: 'print-outline',
        title: 'Print a request, register a licence',
        body: 'A request prints or saves as a PDF to share, and the Licences list has a + button to register a new one.',
      },
    ],
  },
  {
    version: '0.3.47',
    items: [
      {
        icon: 'people-outline',
        title: 'Equipment still with people who left',
        body: 'An asset held by someone whose account is closed is marked Left, and the list has a filter that shows only those.',
      },
      {
        icon: 'log-out-outline',
        title: 'Leavers go through offboarding',
        body: 'Deactivating someone who still holds equipment now points you to Offboard on their page in the web app, which records each return and closes the account itself.',
      },
      {
        icon: 'trash-outline',
        title: 'Delete a record that should never have existed',
        body: 'From the asset page, for import mistakes and duplicates. History is kept, and the tag and serial become free again. A device that really reached the end of its life still goes through disposal.',
      },
      {
        icon: 'pricetags-outline',
        title: 'Statuses that say what they mean',
        body: 'Disposed and donated assets sit in their own list, and the status words read the same on the phone as on the web.',
      },
    ],
  },
  {
    version: '0.3.46',
    items: [
      {
        icon: 'star-outline',
        title: 'A condition score',
        body: 'Each asset now shows how usable it is out of five, with the reasons. A damaged one is zero.',
      },
      {
        icon: 'pricetags-outline',
        title: 'One label, not three',
        body: 'An asset in the repair shop used to say Damaged, In maintenance and In repair all at once. It now says it once.',
      },
    ],
  },
  {
    version: '0.3.45',
    items: [
      {
        icon: 'funnel-outline',
        title: 'Links go where they say',
        body: 'Tapping a figure on Home now opens exactly the assets it counted, instead of the full list of everything.',
      },
    ],
  },
  {
    version: '0.3.44',
    items: [
      {
        icon: 'sparkles-outline',
        title: 'Smoother throughout',
        body: 'Records settle into place instead of snapping in, and an item you confirm slides away as you do it. If your phone is set to reduce motion, none of this moves.',
      },
    ],
  },
  {
    version: '0.3.43',
    items: [
      {
        icon: 'albums-outline',
        title: 'Lists you can scan',
        body: 'Each item now carries an icon for what it is — a laptop, a monitor, a headset — and only its status is highlighted, so a long list is easier on the eye.',
      },
    ],
  },
  {
    version: '0.3.42',
    items: [
      {
        icon: 'chatbox-ellipses-outline',
        title: 'No more pop-ups',
        body: 'The app no longer stops you with a pop-up to say something went through. It tells you at the top of the screen and gets out of the way.',
      },
      {
        icon: 'hand-left-outline',
        title: 'Swipe a sheet away',
        body: 'Handover, stock count and photo sheets can be pulled down to close.',
      },
    ],
  },
  {
    version: '0.3.41',
    items: [
      {
        icon: 'color-palette-outline',
        title: 'The right blue',
        body: 'The app now uses the blue from the PioAssets logo instead of a stand-in.',
      },
      {
        icon: 'sparkles-outline',
        title: 'A tidier app',
        body: 'Text is one consistent size throughout, buttons answer to your touch, and the dark theme finally has depth.',
      },
      {
        icon: 'phone-portrait-outline',
        title: 'It opens properly now',
        body: 'The app shows its mark while it starts instead of a blank white screen.',
      },
    ],
  },
  {
    version: '0.3.40',
    items: [
      {
        icon: 'log-out-outline',
        title: 'Offboarding asks first',
        body: 'Opening offboarding now shows what it would involve. It only starts when you press Start, and one started by mistake can be called off.',
      },
    ],
  },
  {
    version: '0.3.39',
    items: [
      {
        icon: 'language-outline',
        title: 'हिन्दी ਅਤੇ ਪੰਜਾਬੀ',
        body: 'Menu → Language: use the app in Hindi or Punjabi. Amounts stay in rupees.',
      },
    ],
  },
  {
    version: '0.3.38',
    items: [
      {
        icon: 'tablet-landscape-outline',
        title: 'Made for tablets too',
        body: 'On a tablet, Assets, Requests and Awaiting me show the list and the chosen item side by side.',
      },
      {
        icon: 'phone-landscape-outline',
        title: 'Turn a tablet sideways',
        body: 'Tablets can be used in landscape. Phones stay upright as before.',
      },
    ],
  },
  {
    version: '0.3.37',
    items: [
      {
        icon: 'cloud-offline-outline',
        title: 'Works with no signal',
        body: 'Record a handover, a return or a stock count with no connection. It is sent as soon as you are back online.',
      },
      {
        icon: 'alert-circle-outline',
        title: 'Nothing overwritten',
        body: 'If someone else changed the same asset first, yours is held back and shown to you - never applied on top.',
      },
      {
        icon: 'layers-outline',
        title: 'Count stock',
        body: 'Tap Count on any stock line to record what is on the shelf.',
      },
    ],
  },
  {
    version: '0.3.36',
    items: [
      {
        icon: 'apps-outline',
        title: 'Shortcuts on the app icon',
        body: 'Press and hold the PioAssets icon for Scan, New request and My equipment.',
      },
      {
        icon: 'sparkles-outline',
        title: 'This screen',
        body: 'After each update, a short list of what changed. It shows once.',
      },
    ],
  },
  {
    version: '0.3.35',
    items: [
      {
        icon: 'warning-outline',
        title: 'Report a problem',
        body: 'From Home: pick the item and what is wrong, add a photo, send. IT gets it straight away.',
      },
      {
        icon: 'checkmark-circle-outline',
        title: 'Confirm what you received',
        body: 'Anything handed to you waits at the top of Home until you confirm it.',
      },
    ],
  },
  {
    version: '0.3.34',
    items: [
      {
        icon: 'notifications-outline',
        title: 'Act from the notification',
        body: 'Approve or reject a request, or confirm receipt, from the notification itself.',
      },
      {
        icon: 'search-outline',
        title: 'Search by name',
        body: 'Type a colleague’s name to find what they hold and the requests they raised.',
      },
    ],
  },
];

/** At most this many releases at once: somebody three updates behind needs the gist, not a history. */
const MAX_RELEASES = 3;

function compare(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * What to show now. `lastSeen` is the version whose notes were last shown on
 * this phone; null means never - either a fresh install or a phone updating
 * from before this screen existed. Both are shown the current release only.
 */
export function notesToShow(current: string, lastSeen: string | null): ReleaseNotes[] {
  if (lastSeen && compare(lastSeen, current) >= 0) return [];
  return WHATS_NEW.filter(
    (r) =>
      compare(r.version, current) <= 0 &&
      (lastSeen ? compare(r.version, lastSeen) > 0 : r.version === current),
  ).slice(0, MAX_RELEASES);
}

export const WHATS_NEW_SEEN_KEY = 'whatsNew.lastSeen';
