// What dspace-angular 10.1 shows around every page:
//  - the system-wide alert above the header (/api/system/systemwidealerts),
//    with its countdown when it has one;
//  - the footer: copyright line and the links Accessibility settings, Privacy
//    policy, End User Agreement, Send Feedback (when the site allows anonymous
//    feedback). The site's own footer text (dspace.cms.footer) stays above it.
// Both are read once for everybody (shared cache) before a page is drawn.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { loadChrome } from '../../src/layout/index.mjs';
import { metaLang } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { safeHtml } from '../common/sanitize.mjs';

/** Site authorization for a feature (shared, cached). */
export async function siteFeature(ctx, feature) {
  const { site } = await loadChrome(ctx);
  if (!site) {
    return false;
  }
  const uri = encodeURIComponent(ctx.api.objectUri(`/core/sites/${site.uuid}`));
  const r = await ctx.api.get(`/api/authz/authorizations/search/object?uri=${uri}&feature=${feature}`, ctx.shared);
  return (r.body?.page?.totalElements ?? 0) > 0;
}

function countdown(ctx, to) {
  const ms = new Date(to).getTime() - Date.now();
  if (!(ms > 0)) {
    return '';
  }
  const { t } = ctx;
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return html`<strong>${t('ng:system-wide-alert-banner.countdown.prefix')} ${days ? `${t('ng:system-wide-alert-banner.countdown.days', { days })} ` : ''}${t('ng:system-wide-alert-banner.countdown.hours', { hours })} ${t('ng:system-wide-alert-banner.countdown.minutes', { minutes })}</strong> `;
}

export default {
  name: 'chrome',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./chrome.css', import.meta.url));

    app.component('document', async (ctx, page, next) => {
      const [alerts, feedback] = await Promise.all([
        ctx.api.get('/api/system/systemwidealerts/search/active', ctx.shared),
        siteFeature(ctx, 'canSendFeedback'),
      ]);
      ctx.plainChrome = { alerts: list(alerts.body, 'systemwidealerts').filter((a) => a.active), feedback };
      return next(ctx, page);
    });

    app.slot('page.top', (ctx) => (ctx.plainChrome?.alerts ?? []).map((a) => html`<div class="system-alert" role="alert">
${a.countdownTo ? countdown(ctx, a.countdownTo) : ''}${a.message}</div>`));

    app.component('footer', (ctx, chrome) => {
      const { t } = ctx;
      const custom = metaLang(chrome.site, 'dspace.cms.footer', ctx.lang);
      const year = new Date().getFullYear();
      return html`<footer class="site-footer">
<div class="container">
  ${custom ? html`<div class="custom">${safeHtml(custom)}</div>` : ''}
  ${ctx.slot('footer')}
  <p class="copyright"><a href="https://www.dspace.org/" rel="noopener">${t('ng:footer.link.dspace')}</a>
  ${t('ng:footer.copyright', { year })}
  <a href="https://www.lyrasis.org/" rel="noopener">${t('ng:footer.link.lyrasis')}</a></p>
  <nav class="footer-links">
    <a href="/info/accessibility">${t('ng:footer.link.accessibility')}</a>
    <a href="/info/privacy">${t('ng:footer.link.privacy-policy')}</a>
    <a href="/info/end-user-agreement">${t('ng:footer.link.end-user-agreement')}</a>
    ${ctx.plainChrome?.feedback ? html`<a href="/info/feedback">${t('ng:footer.link.feedback')}</a>` : ''}
  </nav>
</div>
</footer>`;
    });
  },
};
