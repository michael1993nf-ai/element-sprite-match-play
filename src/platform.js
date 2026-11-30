// Poki SDK bridge (user decision 2026-11-30: Poki web release). The SDK script is only injected into the Poki build
// (tools/build_poki.py); in local development and in the iOS app window.PokiSDK is absent and every call is a no-op.
// Events follow https://developers.poki.com/guide/sdk-html5: init -> gameLoadingFinished; gameplayStart / gameplayStop
// around real play; commercialBreak at natural breaks (before a level starts) with input and sound frozen.
const sdk = () => window.PokiSDK;
let playing = false;

export const platform = {
  adActive: false,
  async init() {
    if (!sdk()) return;
    try { await sdk().init(); } catch (_) { /* ad blocker: the game still runs, ads just never play */ }
  },
  loaded() { try { sdk()?.gameLoadingFinished(); } catch (_) { /* no SDK */ } },
  start() { if (!playing && sdk()) { playing = true; try { sdk().gameplayStart(); } catch (_) { /* no SDK */ } } },
  stop() { if (playing && sdk()) { playing = false; try { sdk().gameplayStop(); } catch (_) { /* no SDK */ } } },
  // Poki decides whether an ad actually plays (it throttles them); we only offer the break.
  async ad(sfx) {
    if (!sdk()) return;
    this.stop(); this.adActive = true; sfx.adMute(true);
    try { await sdk().commercialBreak(); } catch (_) { /* no ad */ }
    sfx.adMute(false); this.adActive = false;
  },
};
