// What dspace-angular 10.1 shows around every page:
//  - the system-wide alert above the header (/api/system/systemwidealerts),
//    with its countdown when it has one;
//  - the footer: copyright line (and this frontend's credit after it,
//    plugins/common/footer-credit.mjs) and the links Accessibility settings, Privacy
//    policy, End User Agreement, Send Feedback (when the site allows anonymous
//    feedback), and "COAR Notify" (/info/coar-notify-support) when the
//    backend grants coarNotifyEnabled (DSpace: ldn.enabled). The site's own
//    footer text (dspace.cms.footer) stays above it. Plugins put links first
//    in the list through the footer.links slot (plugins/cookies: Cookie settings).
// Both are read once for everybody (shared cache) before a page is drawn;
// a logged-in user's authorizations are asked with their session.

import { list } from '../../src/core/api.mjs';
import { isAuthorized } from '../../src/core/authz.mjs';
import { html } from '../../src/core/html.mjs';
import { metaLang } from '../../src/layout/util.mjs';
import { dspaceLink, footerCredit } from '../common/footer-credit.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { markdownViewer } from '../common/markdown.mjs';
import { safeHtml } from '../common/sanitize.mjs';

/** Site authorization for a feature (anonymous visitors: shared, cached). */
export function siteFeature(ctx, feature) {
  return isAuthorized(ctx, feature);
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
    // the alerts are the same for everybody (public client, shared cache);
    // the two features come with the layout's one site-features request
    app.prefetch((ctx) => ctx.publicApi.get('/api/system/systemwidealerts/search/active', ctx.shared));
    app.siteFeatures('canSendFeedback', 'coarNotifyEnabled');
    // dspace-angular's src/assets/images/n-coar.svg (footer COAR Notify link)
    app.asset('/_plugin/chrome/n-coar.svg', new URL('./n-coar.svg', import.meta.url));

    app.component('document', async (ctx, page, next) => {
      // as Angular's footer: isAuthorized(canSendFeedback) and
      // NotifyInfoService.isCoarConfigEnabled() = isAuthorized(coarNotifyEnabled), both on the Site
      const [alerts, feedback, coarNotify] = await Promise.all([
        ctx.publicApi.get('/api/system/systemwidealerts/search/active', ctx.shared),
        siteFeature(ctx, 'canSendFeedback'),
        siteFeature(ctx, 'coarNotifyEnabled'),
      ]);
      ctx.plainChrome = { alerts: list(alerts.body, 'systemwidealerts').filter((a) => a.active), feedback, coarNotify };
      return next(ctx, page);
    });

    app.slot('page.top', (ctx) => (ctx.plainChrome?.alerts ?? []).map((a) => html`<div class="system-alert" role="alert">
${a.countdownTo ? countdown(ctx, a.countdownTo) : ''}<span class="system-alert-message">${safeHtml(a.message)}</span></div>`));

    app.component('footer', (ctx, chrome) => {
      const { t } = ctx;
      const custom = metaLang(chrome.site, 'dspace.cms.footer', ctx.lang);
      const year = new Date().getFullYear();
      return html`<footer class="site-footer">
<div class="container">
  ${custom ? html`<div class="custom">${markdownViewer(ctx, custom)}</div>` : ''}
  ${ctx.slot('footer')}
  <p class="copyright">${dspaceLink(t, ctx.config, ' rel="noopener"')}
  ${t('ng:footer.copyright', { year })}
  <a href="https://www.lyrasis.org/" rel="noopener">${t('ng:footer.link.lyrasis')}</a>
  <span class="credit">${footerCredit(t, ctx.config)}</span></p>
  <nav class="footer-links">
    ${ctx.slot('footer.links')}
    <a href="/info/accessibility">${t('ng:footer.link.accessibility')}</a>
    <a href="/info/privacy">${t('ng:footer.link.privacy-policy')}</a>
    <a href="/info/end-user-agreement">${t('ng:footer.link.end-user-agreement')}</a>
    ${ctx.plainChrome?.feedback ? html`<a href="/info/feedback">${t('ng:footer.link.feedback')}</a>` : ''}
  </nav>
  ${/* the logo next to its own words: decorative (alt=""), WCAG 1.1.1 */ ''}
  ${ctx.plainChrome?.coarNotify ? html`<p class="coar-notify"><a href="/info/coar-notify-support"><img src="${ctx.app.assetUrl('/_plugin/chrome/n-coar.svg')}" alt="" height="20">
${t('ng:footer.link.coar-notify-support')}</a></p>` : ''}
</div>
</footer>`;
    });
  },
};
