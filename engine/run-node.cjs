// One slice per process: the engine does not shut down on its own.
const path = require('node:path');
process.on('message', async ({ files, args, output, timeoutMs }) => {
  const log = [];
  const keep = (line) => { log.push(String(line)); if (log.length > 200) log.shift(); };
  const finish = (reply) => process.send({ log, ...reply }, () => process.exit(0));
  try {
    const script = path.join(__dirname, 'bambu-slicer.js');
    const engine = await require(script)({ print: keep, printErr: keep, mainScriptUrlOrBlob: script });
    for (const dir of ['/bambu/bin', '/bambu/resources/profiles', '/bambu/resources/info', '/in', '/out']) engine.FS.mkdirTree(dir);
    for (const file of files) engine.FS.writeFile(file.path, file.data);
    engine.callMain(args);
    const deadline = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      let result;
      try { result = JSON.parse(engine.FS.readFile('/out/result.json', { encoding: 'utf8' })); } catch { if (Date.now() < deadline) return; }
      clearInterval(timer);
      if (!result) return finish({ error: 'The slicer did not finish in time.' });
      let project;
      try { project = engine.FS.readFile(`/out/${output}`); } catch { /* a failed slice writes none */ }
      finish({ result, project });
    }, 50);
  } catch (error) { finish({ error: String(error?.message ?? error) }); }
});
