/**
 * Browser version: registers the service worker (so Arca opens without a connection and can
 * live on the iPhone home screen) and asks the browser to keep Arca's storage when space
 * runs low. Both are best effort: Arca works the same if the browser says no.
 */
export function install(): void {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  }
  void navigator.storage?.persist?.().catch(() => false)
}
