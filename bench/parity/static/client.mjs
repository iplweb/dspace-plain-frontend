// Browser side of ?mode=csr: the same data loading and rendering as the
// server, run in the browser against REST on the same origin (/server).

import { createApi } from '/shared/api.mjs';
import { route } from '/shared/routes.mjs';

const config = JSON.parse(document.getElementById('cfg').textContent);
const api = createApi(`${location.origin}/server`, {
  publicBase: config.publicBase,
  credentials: 'include',
});
const r = route(location.pathname);
const data = await r.load(api, ...r.args);
const out = r.render(data);
document.title = out.title;
document.getElementById('app').innerHTML = out.html;
// keep the CSR mode when following links inside the page
for (const a of document.querySelectorAll('#app a[href^="/"]')) {
  a.href += a.href.includes('?') ? '&mode=csr' : '?mode=csr';
}
window.liteRestCalls = api.log.length;
