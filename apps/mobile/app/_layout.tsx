import { Stack, usePathname, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { Dimensions, Platform } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SplashScreen from 'expo-splash-screen';
import { isPhoneSized } from '../src/lib/tablet-layout-rules';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppearanceProvider } from '../src/providers/appearance';
import { SessionProvider, useSession } from '../src/providers/session';
import { LanguageProvider, useT } from '../src/providers/language';
import { gateRedirect } from '../src/lib/session-gate';
import { rememberDestination } from '../src/lib/pending-route';
import { NotificationTaps } from '../src/components/notification-taps';
import { WhatsNewGate } from '../src/components/whats-new-gate';
import { SyncRunner } from '../src/components/sync-banner';
import { ToastHost } from '../src/components/toast';
import { ConfirmHost } from '../src/components/confirm';
import { useTheme } from '../src/theme';

/**
 * U1 - the splash stays up until the session has decided where we are going,
 * instead of the OS tearing it down the moment JavaScript starts. Without
 * this the app showed its navy mark, then a blank frame, then Home or the
 * login screen: the flash that made a two-second launch feel broken.
 *
 * Called at module scope so it runs before the first render, and its failure
 * is swallowed - a splash that will not stay is not a reason to refuse to
 * start.
 */
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Root layout. Wraps the whole app in the safe-area + session providers, and
 * themes the native navigation headers to match the app's palette.
 */
export default function RootLayout() {
  // The provider has to sit above anything calling useTheme - including this
  // file - so the shell is a separate component inside it.
  return (
    <AppearanceProvider>
      {/* v2.84 - above every screen, so one choice changes the whole app. */}
      <LanguageProvider>
        <RootShell />
      </LanguageProvider>
    </AppearanceProvider>
  );
}

/**
 * v2.83 - a phone stays upright, as it always has; a tablet on the IT desk or
 * in the store room may be turned on its side. Decided by the device's
 * shortest side, once, at launch.
 */
function useOrientationPolicy() {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const { width, height } = Dimensions.get('screen');
    const phone = isPhoneSized(width, height);
    void (
      phone
        ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
        : ScreenOrientation.unlockAsync()
    ).catch(() => undefined);
  }, []);
}

function RootShell() {
  useOrientationPolicy();
  const { c } = useTheme();
  // v2.84 - the header bar speaks the chosen language on the screens that
  // are translated; the rest keep their English titles.
  const t = useT();
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="auto" />
        <NotificationTaps />
        <SessionGate />
        <WhatsNewGate />
        <SyncRunner />
        {/* U2 - mounted once, above every screen: what the app says, and
            what it asks before something cannot be taken back. */}
        <ToastHost />
        <ConfirmHost />
        <Stack
          screenOptions={{
            headerShown: false,
            headerStyle: { backgroundColor: c.headerBg },
            headerTintColor: c.text,
            headerTitleStyle: { fontWeight: '700' },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.background },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="login" />
          <Stack.Screen name="forgot-password" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="asset/[id]" options={{ headerShown: true, title: 'Asset' }} />
          <Stack.Screen name="asset/new" options={{ headerShown: true, title: 'Register asset' }} />
          <Stack.Screen name="asset/edit" options={{ headerShown: true, title: 'Edit asset' }} />
          <Stack.Screen
            name="asset/receipt"
            options={{ headerShown: true, title: 'Handover receipt' }}
          />
          <Stack.Screen name="invoice/new" options={{ headerShown: true, title: 'Add invoice' }} />
          <Stack.Screen name="invoice/[id]" options={{ headerShown: true, title: 'Invoice' }} />
          <Stack.Screen
            name="notifications"
            options={{ headerShown: true, title: 'Notifications' }}
          />
          <Stack.Screen name="menu/[group]" options={{ headerShown: true, title: 'Menu' }} />
          <Stack.Screen
            name="people-invitations"
            options={{ headerShown: true, title: 'Pending invitations' }}
          />
          <Stack.Screen name="person/[id]" options={{ headerShown: true, title: 'Person' }} />
          <Stack.Screen
            name="person/offboard"
            options={{ headerShown: true, title: 'Offboarding' }}
          />
          <Stack.Screen
            name="my-equipment"
            options={{ headerShown: true, title: t('equipment.title') }}
          />
          <Stack.Screen name="help" options={{ headerShown: true, title: 'Help' }} />
          <Stack.Screen name="request/[id]" options={{ headerShown: true, title: 'Request' }} />
          <Stack.Screen
            name="report-problem"
            options={{ headerShown: true, title: t('problem.title') }}
          />
          <Stack.Screen name="sync" options={{ headerShown: true, title: t('sync.title') }} />
          <Stack.Screen
            name="settings/language"
            options={{ headerShown: true, title: t('language.title') }}
          />
          <Stack.Screen
            name="whats-new"
            options={{ headerShown: true, title: 'What’s new', presentation: 'modal' }}
          />
          <Stack.Screen name="scan" options={{ headerShown: true, title: 'Scan' }} />
          <Stack.Screen
            name="purchase-orders"
            options={{ headerShown: true, title: 'Receive orders' }}
          />
          <Stack.Screen
            name="purchase-order/[id]"
            options={{ headerShown: true, title: 'Purchase order' }}
          />
          <Stack.Screen name="stock" options={{ headerShown: true, title: 'Stock' }} />
          <Stack.Screen name="licenses" options={{ headerShown: true, title: 'Licenses' }} />
          <Stack.Screen
            name="license/new"
            options={{ headerShown: true, title: 'Register licence' }}
          />
          <Stack.Screen
            name="purchase-requests"
            options={{ headerShown: true, title: 'Purchase requests' }}
          />
          <Stack.Screen
            name="purchase-request/[id]"
            options={{ headerShown: true, title: 'Purchase request' }}
          />
          <Stack.Screen
            name="purchase-request/new"
            options={{ headerShown: true, title: 'New purchase request' }}
          />
          <Stack.Screen name="budgets" options={{ headerShown: true, title: 'Budgets' }} />
          <Stack.Screen
            name="laptop-agents"
            options={{ headerShown: true, title: 'Laptop agents' }}
          />
          <Stack.Screen
            name="offer-compare"
            options={{ headerShown: true, title: 'Compare offers' }}
          />
          <Stack.Screen name="license/[id]" options={{ headerShown: true, title: 'License' }} />
          <Stack.Screen name="my-licenses" options={{ headerShown: true, title: 'My licenses' }} />
          <Stack.Screen name="invoices" options={{ headerShown: true, title: 'Invoices' }} />
          <Stack.Screen name="maintenance" options={{ headerShown: true, title: 'Maintenance' }} />
          <Stack.Screen name="work-orders" options={{ headerShown: true, title: 'Work orders' }} />
          <Stack.Screen
            name="work-order/[id]"
            options={{ headerShown: true, title: 'Work order' }}
          />
          <Stack.Screen name="people" options={{ headerShown: true, title: 'People' }} />
          <Stack.Screen name="analytics" options={{ headerShown: true, title: 'Analytics' }} />
          <Stack.Screen name="reports" options={{ headerShown: true, title: 'Reports' }} />
          <Stack.Screen name="expenses" options={{ headerShown: true, title: 'Expenses' }} />
          <Stack.Screen name="audit" options={{ headerShown: true, title: 'Audit log' }} />
          <Stack.Screen name="search" options={{ headerShown: true, title: 'Search' }} />
          <Stack.Screen
            name="verification"
            options={{ headerShown: true, title: 'Verification round' }}
          />

          <Stack.Screen name="settings/index" options={{ headerShown: true, title: 'Settings' }} />
          <Stack.Screen
            name="settings/appearance"
            options={{ headerShown: true, title: 'Appearance' }}
          />
          <Stack.Screen
            name="settings/security"
            options={{ headerShown: true, title: 'Security' }}
          />
          <Stack.Screen
            name="settings/organisation"
            options={{ headerShown: true, title: 'Organisation' }}
          />
          <Stack.Screen name="settings/offices" options={{ headerShown: true, title: 'Offices' }} />
          <Stack.Screen
            name="settings/departments"
            options={{ headerShown: true, title: 'Departments' }}
          />
          <Stack.Screen name="settings/ai" options={{ headerShown: true, title: 'AI settings' }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

/**
 * Keeps every screen behind sign-in and the biometric unlock (v2.78). The
 * start screen always did this; a screen opened directly - a link into the
 * app, a notification, a reload of the web build - did not. Renders nothing.
 */
function SessionGate() {
  const { status } = useSession();
  const segments = useSegments();
  const pathname = usePathname();
  const router = useRouter();
  // U1 - drop the splash once the session knows the answer, so the first
  // screen anyone sees is the one they belong on.
  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);
  // Navigating before the root navigator has mounted throws ("Attempted to
  // navigate before mounting the Root Layout") - seen on a cold load straight
  // onto a record. Wait until the navigator has a state to navigate within.
  const ready = Boolean(useRootNavigationState()?.key);
  const target = gateRedirect(status, segments);
  useEffect(() => {
    if (!ready || !target) return;
    // v2.81 - so a shortcut or link lands where it was going once unlocked.
    if (status === 'locked') rememberDestination(pathname);
    router.replace(target);
  }, [ready, target, router, pathname, status]);
  return null;
}
