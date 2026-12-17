// Information pages, as in dspace-angular 10.1:
//   /info/end-user-agreement   site metadata dc.rights (else a default text)
//   /info/privacy              site metadata dspace.cms.privacy-statement
//   /info/feedback             feedback form (POST /api/tools/feedbacks), only
//                              when the site allows it (canSendFeedback)
//   /info/accessibility        accessibility settings. Angular's two settings
//                              (notification and live-region time-outs) have
//                              nothing to act on here: this frontend shows no
//                              timed pop-ups. The page offers the colour scheme,
//                              or with plugins/accessibility all its settings.
//   /info/coar-notify-support  COAR Notify protocol and the LDN inbox URL
//                              (ldn.notify.inbox); 404 unless the Site grants
//                              coarNotifyEnabled (Angular's notifyInfoGuard)

import { html, raw } from '../../src/core/html.mjs';
import { loadChrome } from '../../src/layout/index.mjs';
import { metaLang } from '../../src/layout/util.mjs';
import { siteFeature } from '../chrome/index.mjs';
import { coarNotifyEnabled, inboxUrls } from '../common/coar.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { markdownViewer } from '../common/markdown.mjs';
import { safeHtml } from '../common/sanitize.mjs';
import { readForm, sendJson, sendPage } from '../common/rest.mjs';

const PAGES = {
  'end-user-agreement': { title: 'ng:info.end-user-agreement.head', field: 'dc.rights', text: 'info.eua.text', markdown: true },
  privacy: { title: 'ng:info.privacy.head', field: 'dspace.cms.privacy-statement', text: 'info.privacy.text' },
};

function feedbackForm(ctx, { values = {}, errors = [] } = {}) {
  const { t } = ctx;
  const title = t('ng:info.feedback.head');
  return {
    title,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ label: t('ng:info.feedback.breadcrumbs') }])}
<h1>${title}</h1>
<p>${t('ng:info.feedback.info')}</p>
${errors.map((e) => html`<p class="notice">${e}</p>`)}
<form class="stacked-form" method="post" action="/_plain/feedback">
<label>${t('ng:info.feedback.email-label')} <input type="email" name="email" required value="${values.email ?? ''}" autocomplete="email">
<small class="muted">${t('ng:info.feedback.email_help')}</small></label>
<label>${t('ng:info.feedback.comments')} <textarea name="message" rows="6" required>${values.message ?? ''}</textarea></label>
<label>${t('ng:info.feedback.page-label')} <input name="page" value="${values.page ?? ''}">
<small class="muted">${t('ng:info.feedback.page_help')}</small></label>
<p><button type="submit">${t('ng:info.feedback.send')}</button></p>
</form>`,
  };
}

export default {
  name: 'info',
  setup(app) {
    useAngularMessages(app);
    app.messages({
      en: {
        'info.eua.text': '<p>By using this repository you agree to use its content in accordance with the licences '
          + 'given for each item and with applicable copyright law.</p>',
        'info.privacy.text': '<p>This repository logs page views and downloads for usage statistics. '
          + 'It sets cookies only for your language and colour scheme choices.</p>',
        'info.a11y.none': 'This site shows no messages that disappear after a time, so there are no time-outs to set.',
        'info.a11y.scheme': 'Colour scheme', 'info.a11y.auto': 'Follow the system', 'info.a11y.light': 'Light',
        'info.a11y.dark': 'Dark',
      },
      pl: {
        'info.eua.text': '<p>Korzystając z repozytorium, zgadzasz się używać jego zawartości zgodnie z licencjami '
          + 'podanymi przy pozycjach i z prawem autorskim.</p>',
        'info.privacy.text': '<p>Repozytorium zapisuje wyświetlenia i pobrania na potrzeby statystyk. '
          + 'Ciasteczka służą wyłącznie do zapamiętania języka i schematu kolorów.</p>',
        'info.a11y.none': 'Ta strona nie pokazuje komunikatów znikających po czasie, więc nie ma czasów do ustawienia.',
        'info.a11y.scheme': 'Schemat kolorów', 'info.a11y.auto': 'Jak w systemie', 'info.a11y.light': 'Jasny',
        'info.a11y.dark': 'Ciemny',
      },
    });
    for (const [slug, page] of Object.entries(PAGES)) {
      app.route(`/info/${slug}`, async (ctx) => {
        const { site } = await loadChrome(ctx);
        const text = metaLang(site, page.field, ctx.lang) || ctx.t(page.text);
        // the agreement is Angular's ds-markdown-viewer (Markdown when markdown.enabled);
        // the privacy text is plain's own (Angular's privacy page is static): HTML
        const body = page.markdown ? markdownViewer(ctx, text) : safeHtml(text);
        return {
          title: ctx.t(page.title),
          body: html`${ctx.c.breadcrumbs([{ label: ctx.t(page.title) }])}<h1>${ctx.t(page.title)}</h1><div class="cms info">${body}</div>
${ctx.slot(`info.${slug}`)}`,
        };
      });
    }

    app.route('/info/accessibility', (ctx) => {
      const { t } = ctx;
      const title = t('ng:info.accessibility-settings.title');
      // plugins/accessibility: all its settings here, open (the footer links to this page)
      if (ctx.app.accessibilityPanel) {
        return {
          title,
          body: html`${ctx.c.breadcrumbs([{ label: t('ng:info.accessibility-settings.breadcrumbs') }])}<h1>${title}</h1>
${ctx.c.accessibility('page')}
<noscript><p>${t('a11y.nojs')}</p></noscript>
<p>${t('info.a11y.none')}</p>`,
        };
      }
      const schemes = ctx.config.colorScheme === 'auto' ? ['auto', 'light', 'dark'] : [];
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:info.accessibility-settings.breadcrumbs') }])}<h1>${title}</h1>
<p>${t('info.a11y.none')}</p>
${schemes.length ? html`<fieldset class="a11y-scheme"><legend>${t('info.a11y.scheme')}</legend>
${schemes.map((s) => html`<label class="inline"><input type="radio" name="scheme" value="${s}"> ${t(`info.a11y.${s}`)}</label> `)}
</fieldset>
<script>(function(){var k="plain-scheme",c;try{c=localStorage.getItem(k)||"auto"}catch(e){c="auto"}
document.querySelectorAll('.a11y-scheme input').forEach(function(i){i.checked=i.value===c;i.addEventListener('change',function(){
try{if(i.value==="auto"){localStorage.removeItem(k);delete document.documentElement.dataset.scheme}else{localStorage.setItem(k,i.value);document.documentElement.dataset.scheme=i.value}}catch(e){}})})})();</script>` : ''}`,
      };
    });

    // NotifyInfoComponent (src/app/info/notify-info/): the texts are Angular's
    // own, with HTML (trusted translations); the inbox URLs are escaped.
    app.route('/info/coar-notify-support', async (ctx) => {
      const { t } = ctx;
      if (!(await coarNotifyEnabled(ctx))) {
        ctx.fail(404);
      }
      const urls = await inboxUrls(ctx);
      const links = urls.map((url) => String(html`<a href="${url}" target="_blank" rel="noopener">${url}</a>`)).join(', ');
      const title = t('ng:info.coar-notify-support.title');
      return {
        title,
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:info.coar-notify-support.breadcrumbs') }])}
<h1>${t('ng:coar-notify-support.title')}</h1>
<p>${raw(t('ng:coar-notify-support-title.content'))}</p>
<h2>${t('ng:coar-notify-support.ldn-inbox.title')}</h2>
<p>${raw(t('ng:coar-notify-support.ldn-inbox.content', { ldnInboxUrl: links }))}</p>
<h2>${t('ng:coar-notify-support.message-moderation.title')}</h2>
<p>${t('ng:coar-notify-support.message-moderation.content')}
<a href="/info/feedback">${t('ng:coar-notify-support.message-moderation.feedback-form')}</a></p>`,
      };
    });

    app.route('/info/feedback', async (ctx) => {
      if (!(await siteFeature(ctx, 'canSendFeedback'))) {
        ctx.fail(403);
      }
      const referer = ctx.req.headers.referer ?? '';
      return { ...feedbackForm(ctx, { values: { page: ctx.query.get('page') ?? referer } }), cacheable: false };
    }, { cache: false });

    app.endpoint('POST', '/_plain/feedback', async (req, res, ctx) => {
      const { t } = ctx;
      ctx.checkOrigin(); // DSpace e-mails the feedback: not from a form on another site
      let form;
      try {
        form = await readForm(req);
      } catch (error) {
        if (!(error instanceof RangeError)) {
          throw error;
        }
        res.writeHead(413).end();
        return;
      }
      const values = Object.fromEntries(form);
      const errors = [];
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.email ?? '')) {
        errors.push(t('ng:info.feedback.error.email.required'));
      }
      if (!values.message?.trim()) {
        errors.push(t('ng:info.feedback.error.message.required'));
      }
      if (errors.length) {
        await sendPage(ctx, res, 400, feedbackForm(ctx, { values, errors }));
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/tools/feedbacks', { email: values.email, message: values.message, page: values.page ?? '' });
      if (!answer.ok) {
        await sendPage(ctx, res, answer.status === 403 || answer.status === 401 ? 403 : 400,
          feedbackForm(ctx, { values, errors: [answer.body?.message ?? `HTTP ${answer.status}`] }));
        return;
      }
      await sendPage(ctx, res, 200, {
        title: t('ng:info.feedback.head'),
        body: html`<h1>${t('ng:info.feedback.head')}</h1><p class="notice ok">${t('ng:info.feedback.create.success')}</p><p><a class="button" href="/">${t('ng:404.link.home-page')}</a></p>`,
      });
    });
  },
};
