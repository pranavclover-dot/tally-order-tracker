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
