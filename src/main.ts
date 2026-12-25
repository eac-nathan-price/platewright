import { StudioSession } from './core';
import { awaitParent, randomId, serve } from './embed';
import { browserEngine, loadPresets, ownEngine } from './engine/browser';
const query = new URLSearchParams(location.search), embed = query.get('embed'), host = document.getElementById('studio')!;
if (embed && parent !== window) {
  const waiting = awaitParent();
  void waiting.then(async (port) => {
    try {
      let send: ReturnType<typeof serve> | undefined;
      let session: StudioSession;
      const engine = ownEngine(query.get('engine')), onProgress = (fraction: number) => send?.('progress', fraction);
      if (embed === 'headless') session = new StudioSession({ library: await loadPresets('./presets/'), engine: browserEngine('./engine/', onProgress, engine), newId: randomId });
      else ({ session } = await (await import('./ui')).mountStudio(host, { base: './', ...(engine ? { engine } : {}), onProgress, onSliced: (outcome) => send?.('sliced', outcome), onSave: (name, file) => send?.('save', { name, file }) }));
      send = serve(session, port);
      port.postMessage({ ready: true });
    } catch (error) { port.postMessage({ failed: (error as Error).message }); }
  });
} else void import('./ui').then(({ mountStudio }) => mountStudio(host, { base: './' }));
