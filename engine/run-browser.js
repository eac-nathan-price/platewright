// A classic worker that runs one slice. The caller ends it afterwards: the engine never exits itself.
'use strict';
// A thread whose script is refused says so once, often before the engine listens, which then waits for ever.
const Thread = self.Worker;
self.Worker = class extends Thread {
  constructor(...from) { super(...from); this.addEventListener('error', (event) => { if (!event.message) self.postMessage({ reply: { log: [], error: 'The slicer could not start its threads. Serve bambu-slicer.js with the headers run-browser.js has.' } }); }); }
};
// `script` is another address for the engine; its .wasm is beside it, under the same query.
self.onmessage = async ({ data: { files, args, output, timeoutMs, script = new URL('bambu-slicer.js' + self.location.search, self.location.href).href } }) => {
  const log = [];
  const keep = (line) => { log.push(String(line)); if (log.length > 200) log.shift(); const step = /(\d{1,3})%?\s*=>\s*(.+)$/.exec(String(line)); if (step) self.postMessage({ progress: Number(step[1]) / 100 }); };
  try {
    importScripts(script);
    const engine = await self.BambuSlicer({ print: keep, printErr: keep, mainScriptUrlOrBlob: script, locateFile: (name) => new URL(name + new URL(script).search, script).href });
    for (const dir of ['/bambu/bin', '/bambu/resources/profiles', '/bambu/resources/info', '/in', '/out']) engine.FS.mkdirTree(dir);
    for (const file of files) engine.FS.writeFile(file.path, file.data);
    engine.callMain(args);
    const deadline = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      let result;
      try { result = JSON.parse(engine.FS.readFile('/out/result.json', { encoding: 'utf8' })); } catch { if (Date.now() < deadline) return; }
      clearInterval(timer);
      if (!result) return self.postMessage({ reply: { log, error: 'The slicer did not finish in time.' } });
      let project;
      try { project = engine.FS.readFile('/out/' + output); } catch { /* a failed slice writes none */ }
      self.postMessage({ reply: { log, result, project } }, project ? [project.buffer] : []);
    }, 50);
  } catch (error) { self.postMessage({ reply: { log, error: String((error && error.message) || error) } }); }
};
