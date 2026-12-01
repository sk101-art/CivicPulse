'use client';

import { useEffect } from 'react';
import { useOfflineSync } from '@/hooks/useOfflineSync';

/**
 * Keeps offline reporting ready on every citizen page:
 *  - makes sure this phone has a device key registered with the server while online, so a report
 *    signed later with no signal is accepted;
 *  - sends any reports saved offline (from the app or the offline form) as soon as there is a
 *    connection, whichever citizen page is open.
 * Renders nothing.
 */
export function OfflineReadiness() {
  const { isOnline } = useOfflineSync(); // the hook flushes the queue whenever it is online

  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    (async () => {
      try {
        const { initDeviceKey } = await import('@/lib/evidence/deviceKey');
        if (!cancelled) await initDeviceKey();
      } catch {
        // best effort: the report page registers the key again before signing
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  return null;
}
