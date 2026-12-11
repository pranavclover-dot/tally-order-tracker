// When this app runs inside another site's frame (the Clover app's Sales Order tab), browsers
// refuse to show the notification prompt. So notifications are turned on in a window of its own.
export const isEmbedded = (() => {
  try { return window.self !== window.top; } catch { return true; }
})();

// Opens this app in its own window on the "Allow Notifications" step for this salesman.
export function enablePushInOwnWindow(name) {
  const url = `${window.location.origin}/salesman-login?push=1${name ? `&name=${encodeURIComponent(name)}` : ''}`;
  window.open(url, '_blank', 'noopener');
}

// iPhone/iPad only allow web notifications in a web app opened from the Home Screen
// (not in Safari, not in another app's window, not inside the Clover app).
export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.navigator.standalone === true ||
  (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
export const iosNeedsHomeScreen = isIOS && (isEmbedded || !isStandalone);
export const IOS_STEPS = 'On iPhone, notifications only work from the Orders app on your Home Screen:\n' +
  '1. Open tally-order-tracker.vercel.app in Safari\n' +
  '2. Tap Share, then Add to Home Screen\n' +
  '3. Open Orders from your Home Screen, log in and tap Allow Notifications';
