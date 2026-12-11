/**
 * Google Analytics, started once the site has said whether this reader is
 * asked first (services/analytics.js). The switch to turn it on or off is in
 * Settings, under Privacy.
 */
import { startAnalytics } from '../../services/analytics.js';
import { VERSION } from '../../version.js';

export default {
  id: 'analytics',
  setup(ctx) {
    const { account, platform } = ctx;
    if (!account) return;
    // A browser driven by a script (the tests) is not a reader.
    if (globalThis.navigator?.webdriver) return;
    let started = false;
    const off = account.onChange(() => {
      if (started || account.available === null) return;
      started = true;
      off();
      startAnalytics({ account, platform, version: VERSION });
    });
  },
};
