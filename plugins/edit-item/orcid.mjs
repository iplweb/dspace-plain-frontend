// The ORCID page of a researcher profile item, /items/<id>/orcid
// (dspace-angular 10.1 item-page/orcid-page: orcid-auth, orcid-sync-settings,
// orcid-queue). Guard and menu entry: the canSynchronizeWithORCID feature.
//
//   connect      a link to orcid.authorize-url (client id, scopes from the
//                config properties); ORCID sends the user back here with
//                ?code=…, which goes to the profile:
//                PATCH /api/eperson/profiles/<id>  add /orcid <code>
//   disconnect   PATCH  remove /orcid (when orcid.disconnection.allowed-users
//                lets the owner do it)
//   settings     PATCH  replace /orcid/mode, /orcid/publications,
//                /orcid/fundings, /orcid/profile
//   queue        GET    /api/eperson/orcidqueues/search/findByProfileItem
//                send:  POST /api/eperson/orcidhistories (uri-list: the entry)
//                discard: DELETE /api/eperson/orcidqueues/<id>
//
// The profile id is the authority of the item's dspace.object.owner, as in
// Angular. Every change is a form posted here, then back (POST-redirect-GET).

import { meta } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { dsoUrl, siteOrigin } from '../../src/layout/util.mjs';
import { itemSubPage, list, loadItem, nameOf, purgePages } from './common.mjs';

const QUEUE_SIZE = 5;
const SYNC_MODES = ['BATCH', 'MANUAL'];
const SYNC_CHOICES = ['DISABLED', 'ALL'];
const SYNC_PROFILE = ['BIOGRAPHICAL', 'IDENTIFIERS'];
const SENT = new Set([200, 201, 204]);

const values = (item, field) => (item.metadata?.[field] ?? []).map((v) => v.value);
const profileId = (item) => item.metadata?.['dspace.object.owner']?.[0]?.authority ?? null;
const scopeLabel = (scope) => `ng:person.page.orcid.scope.${scope.substring(1).replace('/', '-')}`;

/** The current choice, or the default when the item has none of the allowed values. */
function preference(item, field, allowed, fallback) {
  const value = meta(item, field);
  return allowed.includes(value) ? value : fallback;
}

async function configValues(ctx, name) {
  const r = await ctx.publicApi.get(`/api/config/properties/${name}`, ctx.shared);
  return r.ok ? r.body?.values ?? [] : [];
}

async function orcidConfig(ctx) {
  const [authorizeUrl, clientId, scopes, disconnection] = await Promise.all(
    ['orcid.authorize-url', 'orcid.application-client-id', 'orcid.scope', 'orcid.disconnection.allowed-users'].map((n) => configValues(ctx, n)),
  );
  const allowed = disconnection.map((v) => v.toLowerCase());
  return {
    authorizeUrl: authorizeUrl[0], clientId: clientId[0], scopes,
    onlyAdmin: allowed.includes('only_admin'), owner: allowed.includes('admin_and_owner'),
  };
}

/** OrcidAuthService.getOrcidAuthorizeUrl: back to this page (without the query). */
function authorizeHref(ctx, config, item) {
  if (!config.authorizeUrl || !config.clientId) {
    return null;
  }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: `${siteOrigin(ctx)}/items/${item.uuid}/orcid`,
    response_type: 'code',
    scope: config.scopes.join(' '),
  });
  return `${config.authorizeUrl}?${params.toString().replaceAll('+', '%20')}`;
}

function postButton(ctx, item, { action, label, cls = 'button', fields = {} }) {
  return html`<form method="post" action="/items/${item.uuid}/orcid" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session?.formToken ?? ''}">
<input type="hidden" name="action" value="${action}">
${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<button type="submit" class="${cls}">${label}</button>
</form>`;
}

function card(title, body) {
  return html`<section class="ui-card"><h3>${title}</h3><div class="ui-card-body">${body}</div></section>`;
}

/** orcid-auth.component.html */
function authSection(ctx, item, config) {
  const { t } = ctx;
  const authorize = authorizeHref(ctx, config, item);
  if (!values(item, 'dspace.orcid.authenticated').length) {
    const orcid = meta(item, 'person.identifier.orcid');
    return html`<section class="orcid-auth"><h2>${t('ng:person.orcid.registry.auth')}</h2>
<p class="notice">${orcid ? t('ng:person.page.orcid.orcid-not-linked-message', { orcid }) : t('ng:person.page.orcid.no-orcid-message')}</p>
${authorize ? html`<p><a class="button" href="${authorize}" data-orcid="link">${t('ng:person.page.orcid.link')}</a></p>` : ''}
</section>`;
  }
  const granted = values(item, 'dspace.orcid.scope');
  const missing = config.scopes.filter((s) => !granted.includes(s));
  return html`<section class="orcid-auth"><h2>${t('ng:person.orcid.registry.auth')}</h2>
<div class="orcid-cards">
${granted.length ? card(t('ng:person.page.orcid.granted-authorizations'), html`<ul>${granted.map((s) => html`<li>${t(scopeLabel(s))}</li>`)}</ul>`) : ''}
${card(t('ng:person.page.orcid.missing-authorizations'), missing.length
    ? html`<div class="ui-alert warning">${t('ng:person.page.orcid.missing-authorizations-message')}<ul>${missing.map((s) => html`<li>${t(scopeLabel(s))}</li>`)}</ul></div>`
    : html`<p class="notice ok">${t('ng:person.page.orcid.no-missing-authorizations-message')}</p>`)}
</div>
${config.onlyAdmin && !config.owner ? html`<p class="ui-alert warning">${t('ng:person.page.orcid.remove-orcid-message')}</p>` : ''}
${config.owner ? html`<div class="ui-actions">
${missing.length && authorize ? html`<a class="button" href="${authorize}">${t('ng:person.page.orcid.grant-authorizations')}</a>` : ''}
${postButton(ctx, item, { action: 'unlink', label: t('ng:person.page.orcid.unlink'), cls: 'button danger' })}
</div>` : ''}
</section>`;
}

/** orcid-sync-settings.component.html */
function settingsSection(ctx, item) {
  const { t } = ctx;
  const p = 'ng:person.page.orcid';
  const radios = (name, current, prefix) => SYNC_CHOICES.map((value) => html`<label><input type="radio" name="${name}" value="${value}"${current === value ? html` checked` : ''} required> ${t(`${p}.${prefix}.${value.toLowerCase()}`)}</label>`);
  const profile = values(item, 'dspace.orcid.sync-profile');
  return html`<section class="orcid-settings"><h2>${t('ng:person.orcid.sync.setting')}</h2>
${ctx.c.uiForm({
    action: `/items/${item.uuid}/orcid`,
    submit: t(`${p}.save.preference.changes`),
    body: html`<input type="hidden" name="action" value="settings">
${card(t(`${p}.synchronization-mode`), html`<p class="muted">${t(`${p}.synchronization-mode-message`)}</p>
${ctx.c.uiSelect({
    name: 'syncMode', label: t(`${p}.synchronization-mode.label`), required: true,
    value: preference(item, 'dspace.orcid.sync-mode', SYNC_MODES, 'MANUAL'),
    options: SYNC_MODES.map((m) => ({ value: m, label: t(`${p}.synchronization-mode.${m.toLowerCase()}`) })),
  })}`)}
<div class="orcid-cards">
${card(t(`${p}.publications-preferences`), html`<p class="muted">${t(`${p}.synchronization-mode-publication-message`)}</p>
<fieldset class="orcid-choices">${radios('syncPublications', preference(item, 'dspace.orcid.sync-publications', SYNC_CHOICES, 'DISABLED'), 'sync-publications')}</fieldset>`)}
${card(t(`${p}.funding-preferences`), html`<p class="muted">${t(`${p}.synchronization-mode-funding-message`)}</p>
<fieldset class="orcid-choices">${radios('syncFundings', preference(item, 'dspace.orcid.sync-fundings', SYNC_CHOICES, 'DISABLED'), 'sync-fundings')}</fieldset>`)}
${card(t(`${p}.profile-preferences`), html`<p class="muted">${t(`${p}.synchronization-mode-profile-message`)}</p>
${SYNC_PROFILE.map((value) => ctx.c.uiCheckbox({ name: `syncProfile_${value}`, label: t(`${p}.sync-profile.${value.toLowerCase()}`), checked: profile.includes(value) }))}`)}
</div>`,
  })}
</section>`;
}

/** orcid-queue.component.html */
function queueSection(ctx, item, queue) {
  const { t } = ctx;
  const p = 'ng:person.page.orcid.sync-queue';
  const tooltip = (kind) => (kind ? t(`${p}.tooltip.${kind.toLowerCase()}`) : '');
  const entries = list(queue, 'orcidqueues');
  return html`<section class="orcid-queue"><h2>${t('ng:person.orcid.registry.queue')}</h2>
${!entries.length ? html`<p class="notice">${t(`${p}.empty-message`)}</p>` : ctx.c.uiTable({
    columns: [
      { key: 'type', label: t(`${p}.table.header.type`), render: (e) => tooltip(e.recordType) || e.recordType || '' },
      { key: 'description', label: t(`${p}.table.header.description`) },
      {
        key: 'action', label: t(`${p}.table.header.action`), render: (e) => html`<div class="admin-row-actions">
${postButton(ctx, item, { action: 'send', label: tooltip(e.operation) || t(`${p}.send`), cls: 'button small', fields: { entry: e.id } })}
${postButton(ctx, item, { action: 'discard', label: t(`${p}.discard`), cls: 'button small danger', fields: { entry: e.id } })}
</div>`,
      },
    ],
    rows: entries,
    page: queue?.page,
  })}
</section>`;
}

/** The answer of POST /orcidhistories (OrcidQueueComponent.send). */
function sendResult(ctx, r, authorize) {
  const { t } = ctx;
  const p = 'ng:person.page.orcid.sync-queue.send';
  if (r.status === 422) {
    // "… Error codes: title.required,type.required"
    const message = r.body?.message ?? '';
    const codes = message.includes('Error codes:') ? message.substring(message.indexOf(':') + 1).trim().split(',') : [];
    return [[t(`${p}.validation-error`), ...codes.map((c) => t(`${p}.validation-error.${c.trim()}`))].join(' — '), 'error'];
  }
  if (!r.ok) {
    return [t(`${p}.error`), 'error'];
  }
  const status = r.body?.status;
  if (SENT.has(status)) {
    return [t(`${p}.success`), 'success'];
  }
  switch (status) {
    case 400: return [t(`${p}.bad-request-error`), 'error'];
    // the content is HTML with the authorize link; the flash shows text, so the link goes after it
    case 401: return [`${t(`${p}.unauthorized-error.title`)} ${authorize ?? ''}`.trim(), 'error'];
    case 404: return [t(`${p}.not-found-warning`), 'warning'];
    case 409: return [t(`${p}.conflict-error`), 'error'];
    default: return [t(`${p}.error`), 'error'];
  }
}

async function handlePost(ctx, item, profile) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const action = form.get('action');
  const p = 'ng:person.page.orcid';
  const patch = (ops) => ctx.api.patch(`/api/eperson/profiles/${profile}`, ops);
  if (action === 'unlink') {
    const r = await patch([{ op: 'remove', path: '/orcid' }]);
    ctx.flash(t(r.ok ? `${p}.unlink.success` : `${p}.unlink.error`), r.ok ? 'success' : 'error');
  } else if (action === 'settings') {
    const pick = (name, allowed) => (allowed.includes(form.get(name)) ? form.get(name) : null);
    const ops = [
      ['/orcid/mode', pick('syncMode', SYNC_MODES)],
      ['/orcid/publications', pick('syncPublications', SYNC_CHOICES)],
      ['/orcid/fundings', pick('syncFundings', SYNC_CHOICES)],
      ['/orcid/profile', SYNC_PROFILE.filter((v) => form.get(`syncProfile_${v}`)).join(',')],
    ].filter(([, value]) => value !== null).map(([path, value]) => ({ op: 'replace', path, value }));
    const r = await patch(ops);
    ctx.flash(t(r.ok ? `${p}.synchronization-settings-update.success` : `${p}.synchronization-settings-update.error`), r.ok ? 'success' : 'error');
  } else if (action === 'send' || action === 'discard') {
    const entry = form.get('entry') ?? '';
    if (!/^\d+$/.test(entry)) {
      ctx.fail(400);
    }
    if (action === 'discard') {
      const r = await ctx.api.del(`/api/eperson/orcidqueues/${entry}`);
      ctx.flash(t(r.ok ? `${p}.sync-queue.discard.success` : `${p}.sync-queue.discard.error`), r.ok ? 'success' : 'error');
    } else {
      const r = await ctx.api.uriList('POST', '/api/eperson/orcidhistories', ctx.api.objectUri(`/eperson/orcidqueues/${entry}`));
      const [text, kind] = sendResult(ctx, r, authorizeHref(ctx, await orcidConfig(ctx), item));
      ctx.flash(text, kind);
    }
  } else {
    ctx.fail(400);
  }
  purgePages(ctx, item.uuid);
  ctx.redirect(`/items/${item.uuid}/orcid`);
}

export function registerOrcid(app) {
  app.route('/items/:id/orcid', async (ctx) => {
    const features = ['canSynchronizeWithORCID'];
    const { item } = await loadItem(ctx, { need: features, query: '', features });
    const { t } = ctx;
    const profile = profileId(item);
    if (!profile) {
      ctx.fail(404);
    }
    if (ctx.req.method === 'POST') {
      return handlePost(ctx, item, profile);
    }
    const code = ctx.query.get('code');
    if (code) {
      // back from ORCID: connect the profile, then show the page without the code
      const r = await ctx.api.patch(`/api/eperson/profiles/${profile}`, [{ op: 'add', path: '/orcid', value: code }]);
      if (!r.ok) {
        ctx.flash(t('ng:person.page.orcid.link.error.message'), 'error');
      }
      purgePages(ctx, item.uuid);
      ctx.redirect(`/items/${item.uuid}/orcid`);
    }
    const linked = values(item, 'dspace.orcid.authenticated').length > 0;
    const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
    const [config, queue] = await Promise.all([
      orcidConfig(ctx),
      linked ? ctx.api.get(`/api/eperson/orcidqueues/search/findByProfileItem?profileItemId=${item.uuid}&page=${page}&size=${QUEUE_SIZE}`) : null,
    ]);
    return itemSubPage(ctx, item, {
      title: `${t('ng:item.page.orcid.title')}: ${nameOf(item)}`,
      crumb: t('ng:item.page.orcid.title'),
      body: html`<h1>${t('ng:item.page.orcid.title')}</h1>
${authSection(ctx, item, config)}
${linked ? settingsSection(ctx, item) : ''}
${linked ? queueSection(ctx, item, queue?.ok ? queue.body : null) : ''}
<p class="edit-return"><a class="button secondary" href="${dsoUrl(item)}"><span aria-hidden="true">←</span> ${t('ng:item.orcid.return')}</a></p>`,
    });
  }, { methods: ['POST'], cache: false });
}
