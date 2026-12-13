'use strict';
// Drives a running test copy (started with --remote-debugging-port=9333). Usage: node cdp.js '<js>' [shot.png]
const fs = require('fs');
(async () => {
  const [t] = (await (await fetch(`http://127.0.0.1:${process.env.CDP || 9333}/json`)).json()).filter((x) => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let n = 0; const w = new Map(); ws.onmessage = (e) => { const d = JSON.parse(e.data); if (w.has(d.id)) w.get(d.id)(d.result || d.error); };
  const send = (method, params) => new Promise((r) => { w.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const r = await send('Runtime.evaluate', { expression: `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));${process.argv[2]}})()`, awaitPromise: true, returnByValue: true, userGesture: true });
  console.log(r.exceptionDetails ? 'THROWN ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) : JSON.stringify(r.result.value, null, 1));
  if (process.argv[3]) { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); fs.writeFileSync(process.argv[3], Buffer.from(s.data, 'base64')); }
  ws.close();
})();
