// The researcher profile card of /profile (Angular's
// profile-page-researcher-form, profile-claim-item-modal and
// ResearcherProfileDataService). Shown when the backend exposes
// researcher-profile.entity-type, as in Angular.
//
//   GET    /api/eperson/profiles/<eperson uuid>?embed=item  the profile (404: none)
//   GET    /api/discover/search/objects?configuration=eperson_claims&query=person.email:<email>
//                                                           profiles to claim instead
//   POST   /api/eperson/profiles                            create from scratch
//   PATCH  /api/eperson/profiles/<id>  replace /visible     public / private
//   DELETE /api/eperson/profiles/<id>                       delete (after a confirmation)
//
// Without JavaScript every button is a form posting to /profile/researcher,
// then back to /profile (POST-redirect-GET). Angular's claim modal is the
// page /profile/researcher/claim: the suggested items link to their pages,
// where "Claim" (plugins/edit-item/claim.mjs) takes one over.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { dsoUrl, itemTitle } from '../../src/layout/util.mjs';
import { confirmed } from '../../src/ui/forms.mjs';

const ACTION = '/profile/researcher';

/** The user's profile (embedding its item), or null when there is none. */
export async function findProfile(ctx) {
  const r = await ctx.api.get(`/api/eperson/profiles/${ctx.user.uuid}?embed=item`);
  if (r.status === 404 || r.status === 204) {
    return null;
  }
  if (!r.ok) {
    throw r.error ?? new Error(`researcher profile: HTTP ${r.status}`);
  }
  return r.body;
}

/** Person items that may already be the user's (ProfileClaimService). */
async function claimSuggestions(ctx, email) {
  if (!email) {
    return [];
  }
  const params = new URLSearchParams({ configuration: 'eperson_claims', query: `person.email:${email}` });
  const r = await ctx.api.get(`/api/discover/search/objects?${params}`);
  return r.ok ? list(r.body?._embedded?.searchResult, 'objects').map((o) => o._embedded?.indexableObject).filter(Boolean) : [];
}

function button(ctx, { action, label, danger = false, confirm }) {
  return html`<form method="post" action="${ACTION}" class="inline-form">
<input type="hidden" name="_token" value="${ctx.session?.formToken ?? ''}">
<input type="hidden" name="action" value="${action}">
${confirm ? ctx.c.uiDangerButton({ label, confirm, danger }) : html`<button type="submit" class="button${danger ? ' danger' : ''}">${label}</button>`}
</form>`;
}

/** The card body: status and actions (profile-page-researcher-form.component.html). */
export function researcherCard(ctx, profile) {
  const { t } = ctx;
  if (!profile) {
    return html`<p>${t('ng:researcher.profile.not.associated')}</p>
<div class="ui-actions">${button(ctx, { action: 'create', label: t('ng:researcher.profile.create.new') })}</div>`;
  }
  const item = profile._embedded?.item;
  const visible = Boolean(profile.visible);
  return html`<p>${t('ng:researcher.profile.associated')}</p>
<p class="researcher-status">${t('ng:researcher.profile.status')} <strong data-visibility="${visible ? 'public' : 'private'}">${t(visible ? 'ng:researcher.profile.public.visibility' : 'ng:researcher.profile.private.visibility')}</strong></p>
<div class="ui-actions">
${button(ctx, { action: visible ? 'hide' : 'expose', label: t(visible ? 'ng:researcher.profile.hide' : 'ng:researcher.profile.expose') })}
${item ? html`<a class="button" href="${dsoUrl(item)}">${t('ng:researcher.profile.view')}</a>` : ''}
${button(ctx, { action: 'delete', label: t('ng:researcher.profile.delete'), danger: true, confirm: t('ng:confirmation-modal.delete-profile.info') })}
</div>`;
}

async function createFromScratch(ctx) {
  const r = await ctx.api.post('/api/eperson/profiles', undefined);
  ctx.flash(ctx.t(r.ok ? 'ng:researcher.profile.create.success' : 'ng:researcher.profile.create.fail'), r.ok ? 'success' : 'error');
  ctx.redirect('/profile');
}

function purge(ctx, profile) {
  const uuid = profile?._embedded?.item?.uuid;
  if (uuid) {
    ctx.app.pageCache?.purge((key) => key.includes(uuid));
  }
}

export function registerResearcher(app) {
  app.route(ACTION, async (ctx) => {
    ctx.requireLogin();
    if (ctx.req.method !== 'POST') {
      ctx.redirect('/profile');
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    const action = form.get('action');
    if (action === 'create') {
      // Angular asks first when there are person items to claim instead
      const suggestions = await claimSuggestions(ctx, ctx.user.email);
      if (suggestions.length) {
        ctx.redirect(`${ACTION}/claim`);
      }
      return createFromScratch(ctx);
    }
    if (action === 'create-new') {
      if (form.get('not-mine') !== 'on') {
        ctx.redirect(`${ACTION}/claim`);
      }
      return createFromScratch(ctx);
    }
    const profile = await findProfile(ctx);
    if (!profile) {
      ctx.redirect('/profile');
    }
    if (action === 'expose' || action === 'hide') {
      const r = await ctx.api.patch(`/api/eperson/profiles/${profile.id}`, [{ op: 'replace', path: '/visible', value: action === 'expose' }]);
      if (!r.ok) {
        ctx.flash(t('ng:researcher.profile.change-visibility.fail'), 'error');
      }
      purge(ctx, profile);
      ctx.redirect('/profile');
    }
    if (action === 'delete') {
      if (!confirmed(form)) {
        return ctx.c.uiConfirm({
          title: t('ng:confirmation-modal.delete-profile.header'),
          message: t('ng:confirmation-modal.delete-profile.info'),
          action: ACTION,
          fields: form,
          confirm: t('ng:confirmation-modal.delete-profile.confirm'),
          cancel: '/profile',
        });
      }
      const r = await ctx.api.del(`/api/eperson/profiles/${profile.id}`);
      if (!r.ok) {
        ctx.flash(r.error ? `${t('ng:researcherprofile.error.claim.title')}: ${r.error.formMessage(t)}` : t('ng:researcherprofile.error.claim.title'), 'error');
      }
      purge(ctx, profile);
      ctx.redirect('/profile');
    }
    ctx.fail(400);
  }, { methods: ['POST'], cache: false });

  // Angular's profile-claim-item-modal as a page
  app.route(`${ACTION}/claim`, async (ctx) => {
    ctx.requireLogin();
    const { t } = ctx;
    const suggestions = await claimSuggestions(ctx, ctx.user.email);
    return {
      title: t('ng:dso-selector.claim.item.head'),
      body: html`${ctx.c.breadcrumbs([{ href: '/profile', label: t('ng:profile.breadcrumbs') }, { label: t('ng:dso-selector.claim.item.head') }])}
<h1>${t('ng:dso-selector.claim.item.head')}</h1>
<p class="notice">${t('ng:dso-selector.claim.item.body')}</p>
<ul class="claim-suggestions plain-list">${suggestions.map((item) => html`<li><a href="${dsoUrl(item)}">${itemTitle(item)}</a></li>`)}</ul>
${ctx.c.uiForm({
    action: ACTION,
    body: html`<input type="hidden" name="action" value="create-new">
${ctx.c.uiCheckbox({ name: 'not-mine', label: t('ng:dso-selector.claim.item.not-mine-label'), required: true })}`,
    submit: t('ng:dso-selector.claim.item.create-from-scratch'),
    cancel: '/profile',
  })}`,
    };
  }, { cache: false });
}
