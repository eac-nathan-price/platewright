import { StudioSession } from './core';
import { awaitParent, serve } from './embed';
import { browserEngine, loadPresets } from './engine/browser';
const embed = new URLSearchParams(location.search).get('embed'), host = document.getElementById('studio')!;
if (embed && parent !== window) {
  const waiting = awaitParent();
  void waiting.then(async (port) => {
    try {
      let send: ReturnType<typeof serve> | undefined;
      let session: StudioSession;
      if (embed === 'headless') session = new StudioSession({ library: await loadPresets('./presets/'), engine: browserEngine('./engine/', (fraction) => send?.('progress', fraction)) });
      else ({ session } = await (await import('./ui')).mountStudio(host, { base: './', onProgress: (fraction) => send?.('progress', fraction), onSliced: (outcome) => send?.('sliced', outcome), onSave: (name, file) => send?.('save', { name, file }) }));
      send = serve(session, port);
      port.postMessage({ ready: true });
    } catch (error) { port.postMessage({ failed: (error as Error).message }); }
  });
} else void import('./ui').then(({ mountStudio }) => mountStudio(host, { base: './' }));
