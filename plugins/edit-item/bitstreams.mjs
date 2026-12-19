// The "Bitstreams" tab (dspace-angular item-bitstreams) and the upload page
// (item-page/bitstreams/upload), with Angular's REST calls:
//
//   bundles          GET /api/core/items/<id>/bundles
//   bitstreams       GET /api/core/bundles/<id>/bitstreams?page&size=10&embed=format
//   reorder          PATCH /api/core/bundles/<id> [{op: move, from: /_links/bitstreams/<i>/href, path: …/<j>/href}]
//                    (sent at once, as Angular does on drop)
//   delete           PATCH /api/core/bitstreams [{op: remove, path: /bitstreams/<id>}…] ("Save")
//   create bundle    POST /api/core/items/<id>/bundles { name, metadata: {} }
//   upload           POST /api/core/bundles/<id>/bitstreams (multipart "file"), streamed from the browser
//   replace allowed  canReplaceBitstreamAdmin on each bitstream
//
// Without JavaScript the rows have "move up/down" buttons; bitstreams.js adds
// drag and drop, which posts the same move.

import { list } from '../../src/core/api.mjs';
import { objectFeatures } from '../../src/core/authz.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { formatBytes } from '../../src/ui/index.mjs';
import { failure, itemEditPage, itemSubPage, loadItem, purgePages } from './common.mjs';

const PAGE_SIZE = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The item's bundles (Angular's bundles page, all of them). */
export async function itemBundles(ctx, uuid) {
  const r = await ctx.api.get(`/api/core/items/${uuid}/bundles?size=100`);
  return list(r.body, 'bundles');
}

/** Angular's move operation on a bundle's bitstream list. */
export function moveOperation(from, to) {
  return { op: 'move', from: `/_links/bitstreams/${from}/href`, path: `/_links/bitstreams/${to}/href` };
}

/** Angular's removeMultiple: one PATCH on the bitstreams endpoint. */
export function removeOperations(ids) {
  return ids.map((id) => ({ op: 'remove', path: `/bitstreams/${id}` }));
}

function bundlePage(ctx, bundleId) {
  return Math.max(0, (Number.parseInt(ctx.query.get(`p.${bundleId}`) ?? '1', 10) || 1) - 1);
}

function pageLink(ctx, bundleId, n) {
  const next = new URLSearchParams(ctx.url.searchParams);
  next.delete('remove');
  if (n > 0) {
    next.set(`p.${bundleId}`, String(n + 1));
  } else {
    next.delete(`p.${bundleId}`);
  }
  const text = next.toString();
  return `${ctx.url.pathname}${text ? `?${text}` : ''}`;
}

function bundleTable(ctx, item, bundle, r, { first, replaceable, marked }) {
  const { t } = ctx;
  const rows = list(r.body, 'bitstreams');
  const info = r.body?.page ?? { number: 0, size: PAGE_SIZE, totalElements: rows.length, totalPages: 1 };
  const offset = info.number * info.size;
  const total = info.totalElements ?? rows.length;
  return html`<section class="bundle" data-bundle="${bundle.uuid}">
<div class="bundle-head"><h2 id="bundle-${bundle.uuid}">${t('ng:item.edit.bitstreams.bundle.name', { name: bundle.name })}</h2>
<a class="button small secondary" href="/items/${item.uuid}/bitstreams/new?bundle=${bundle.uuid}">⇪ ${t('ng:item.edit.bitstreams.bundle.edit.buttons.upload')}</a></div>
<div class="ui-table-wrap"><table class="ui-table bitstream-table" aria-label="${t('ng:item.edit.bitstreams.bundle.table.aria-label', { bundle: bundle.name })}">
<colgroup><col><col class="col-description"><col class="col-format"><col class="col-actions"></colgroup>
<thead${first ? '' : raw(' class="visually-hidden"')}><tr><th scope="col">${t('ng:item.edit.bitstreams.headers.name')}</th><th scope="col">${t('ng:item.edit.bitstreams.headers.description')}</th>
<th scope="col">${t('ng:item.edit.bitstreams.headers.format')}</th><th scope="col" class="actions-cell">${t('ng:item.edit.bitstreams.headers.actions')}</th></tr></thead>
<tbody data-sortable="${bundle.uuid}">
${rows.map((bs, i) => {
    const index = offset + i;
    return html`<tr class="bitstream-row${marked.has(bs.uuid) ? ' removed' : ''}" data-index="${index}" data-id="${bs.uuid}">
<th scope="row"><span class="drag js-only" draggable="true" title="${t('ng:item.edit.bitstreams.edit.buttons.drag')}" aria-hidden="true">⠿</span> ${bs.name}</th>
<td>${bs.metadata?.['dc.description']?.[0]?.value ?? ''}</td>
<td>${bs._embedded?.format?.shortDescription ?? ''}</td>
<td class="actions-cell">
<a class="button small secondary" href="/bitstreams/${bs.uuid}/download" title="${t('ng:item.edit.bitstreams.edit.buttons.download')}" aria-label="${t('ng:item.edit.bitstreams.edit.buttons.download')}: ${bs.name}">⇩</a>
<a class="button small secondary" href="/bitstreams/${bs.uuid}/edit" title="${t('ng:item.edit.bitstreams.edit.buttons.edit')}"><span aria-hidden="true">✎</span> ${t('ng:item.edit.bitstreams.edit.buttons.edit')}</a>
${replaceable.has(bs.uuid) ? html`<a class="button small secondary" href="/bitstreams/${bs.uuid}/replace" title="${t('ng:item.edit.bitstreams.edit.buttons.replace')}" aria-label="${t('ng:item.edit.bitstreams.edit.buttons.replace')}: ${bs.name}">⇄</a>` : ''}
<button type="submit" class="small secondary move-up" name="move" value="${bundle.uuid}:${index}:${index - 1}"${index === 0 ? raw(' disabled') : ''} title="${t('edit.up')}" aria-label="${t('edit.up')}: ${bs.name}">↑</button>
<button type="submit" class="small secondary move-down" name="move" value="${bundle.uuid}:${index}:${index + 1}"${index >= total - 1 ? raw(' disabled') : ''} title="${t('edit.down')}" aria-label="${t('edit.down')}: ${bs.name}">↓</button>
<label class="remove"><input type="checkbox" name="remove" value="${bs.uuid}"${marked.has(bs.uuid) ? raw(' checked') : ''}> ${t('ng:item.edit.bitstreams.edit.buttons.remove')}</label>
</td></tr>`;
  })}
</tbody></table></div>
${info.totalPages > 1 ? html`<nav class="pagination" aria-label="${bundle.name}">${Array.from({ length: info.totalPages }, (_, n) => (n === info.number
    ? html`<span class="current" aria-current="page">${n + 1}</span>`
    : html`<a href="${pageLink(ctx, bundle.uuid, n)}">${n + 1}</a>`))}</nav>
<p class="muted">${t('ng:item.edit.bitstreams.bundle.displaying', { amount: rows.length, total })}</p>` : ''}
</section>`;
}

async function bitstreamsTab(ctx) {
  const { item, can } = await loadItem(ctx, { need: ['canManageBitstreamBundles'] });
  const { t } = ctx;
  if (ctx.req.method === 'POST') {
    return saveBitstreams(ctx, item);
  }
  const bundles = await itemBundles(ctx, item.uuid);
  const pages = await Promise.all(bundles.map((b) => ctx.api.get(`/api/core/bundles/${b.uuid}/bitstreams`
    + `?page=${bundlePage(ctx, b.uuid)}&size=${PAGE_SIZE}&embed=format`)));
  const all = pages.flatMap((r) => list(r.body, 'bitstreams'));
  const replaceable = new Set((await Promise.all(all.map((bs) => objectFeatures(ctx.api, 'core.bitstreams', bs.uuid,
    ['canReplaceBitstreamAdmin']).then((f) => (f.size ? bs.uuid : null))))).filter(Boolean));
  const marked = new Set((ctx.query.get('remove') ?? '').split(',').filter((id) => UUID.test(id)));
  const buttons = html`<div class="ui-actions"><button type="submit" class="button" name="save" value="1">${t('ng:item.edit.bitstreams.save-button')}</button>
<a class="button secondary" href="${ctx.url.pathname}">${t('ng:item.edit.bitstreams.discard-button')}</a></div>`;
  return itemEditPage(ctx, item, can, {
    tab: 'bitstreams',
    body: html`<div class="ui-alert" id="reorder-description">${t('edit.bitstreams.info')}</div>
<form method="post" class="item-bitstreams" data-bitstreams aria-describedby="reorder-description">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="return" value="${ctx.url.search}">
<button type="submit" name="save" value="1" class="visually-hidden" tabindex="-1" aria-hidden="true">${t('ng:item.edit.bitstreams.save-button')}</button>
<div class="ui-actions"><a class="button" href="/items/${item.uuid}/bitstreams/new">⇪ ${t('ng:item.edit.bitstreams.upload-button')}</a></div>
${bundles.length
    ? bundles.map((bundle, i) => bundleTable(ctx, item, bundle, pages[i], { first: i === 0, replaceable, marked }))
    : html`<p class="ui-alert">${t('ng:item.edit.bitstreams.empty')}</p>`}
${buttons}
</form>`,
    scripts: ['edit-bitstreams'],
  });
}

/** Posted tab form: a move (done at once, like Angular's drop) or "Save" (the removals). */
async function saveBitstreams(ctx, item) {
  const { t } = ctx;
  const form = await ctx.readForm();
  const back = new URLSearchParams(String(form.get('return') ?? '').replace(/^\?/, ''));
  back.delete('remove');
  const removals = form.getAll('remove').filter((id) => UUID.test(id));
  const move = /^([0-9a-f-]{36}):(\d+):(\d+)$/i.exec(form.get('move') ?? '');
  if (move && !form.get('save')) {
    const [, bundleId, from, to] = move;
    const r = await ctx.api.patch(`/api/core/bundles/${bundleId}`, [moveOperation(Number(from), Number(to))]);
    if (r.ok) {
      ctx.flash(t('ng:item.edit.bitstreams.notifications.move.saved.content'), 'success');
    } else {
      ctx.flash(failure(ctx, r, 'ng:item.edit.bitstreams.notifications.move.failed.title'), 'error');
    }
    purgePages(ctx, item.uuid);
    // bitstreams marked for removal stay marked
    if (removals.length) {
      back.set('remove', removals.join(','));
    }
    const text = back.toString();
    ctx.redirect(`${ctx.url.pathname}${text ? `?${text}` : ''}#bundle-${bundleId}`);
  }
  if (!removals.length) {
    ctx.flash(t('edit.nochanges'));
    ctx.redirect(ctx.url.pathname);
  }
  const r = await ctx.api.patch('/api/core/bitstreams', removeOperations(removals));
  if (!r.ok) {
    ctx.flash(failure(ctx, r, 'ng:item.edit.bitstreams.notifications.remove.failed.title'), 'error');
    back.set('remove', removals.join(','));
    ctx.redirect(`${ctx.url.pathname}?${back}`);
  }
  purgePages(ctx, item.uuid);
  ctx.flash(t('ng:item.edit.bitstreams.notifications.remove.saved.content'), 'success');
  ctx.redirect(ctx.url.pathname);
  return null;
}

/** Upload page: choose a bundle (or name a new one), choose a file; then the new bitstream's edit page. */
async function uploadPage(ctx) {
  const { item } = await loadItem(ctx, { need: ['canManageBitstreamBundles'] });
  const { t } = ctx;
  const back = `/items/${item.uuid}/edit/bitstreams`;
  if (ctx.req.method === 'POST') {
    let bundleId = '';
    let newName = '';
    let created = false;
    let result = null;
    let problem = null;
    for await (const part of ctx.readMultipart()) {
      if (part.filename === undefined) {
        if (part.name === 'bundle') {
          bundleId = part.value;
        } else if (part.name === 'newBundle') {
          newName = part.value.trim();
        }
        continue;
      }
      if (!part.filename || result || problem) {
        await part.skip(); // an empty file input, or a second file
        continue;
      }
      if (newName) {
        // "Create bundle" (itemService.createBundle), then upload into it
        const r = await ctx.api.post(`/api/core/items/${item.uuid}/bundles`, { name: newName, metadata: {} });
        if (!r.ok) {
          problem = failure(ctx, r, 'ng:item.bitstreams.upload.notifications.upload.failed');
          await part.skip();
          continue;
        }
        created = true;
        bundleId = r.body.uuid;
      }
      if (!UUID.test(bundleId)) {
        problem = t('ng:item.bitstreams.upload.bundle.placeholder');
        await part.skip();
        continue;
      }
      result = await ctx.api.upload(`/api/core/bundles/${bundleId}/bitstreams`, [
        { name: 'file', filename: part.filename, type: part.type, stream: part.stream },
      ]);
    }
    const again = ctx.url.pathname + (UUID.test(bundleId) ? `?bundle=${bundleId}` : '');
    if (created) {
      ctx.flash(t('ng:item.bitstreams.upload.notifications.bundle.created.content'), 'success');
    }
    if (problem) {
      ctx.flash(problem, 'error');
      ctx.redirect(again);
    }
    if (!result) {
      ctx.flash(t('edit.upload.nofile'), 'error');
      ctx.redirect(again);
    }
    if (!result.ok || !result.body?.uuid) {
      ctx.flash(failure(ctx, result, 'ng:item.bitstreams.upload.notifications.upload.failed'), 'error');
      ctx.redirect(again);
    }
    purgePages(ctx, item.uuid);
    ctx.flash(t('edit.upload.done', { name: result.body.name }), 'success');
    ctx.redirect(`/bitstreams/${result.body.uuid}/edit?itemId=${item.uuid}`);
  }
  const bundles = await itemBundles(ctx, item.uuid);
  const selected = ctx.query.get('bundle') ?? bundles.find((b) => b.name === 'ORIGINAL')?.uuid ?? '';
  const max = ctx.limits.fileBytes;
  return itemSubPage(ctx, item, {
    title: t('ng:item.bitstreams.upload.title'),
    body: html`<h1>${t('ng:item.bitstreams.upload.title')}</h1>
<p><strong>${t('ng:item.bitstreams.upload.item')}</strong> ${item.name}</p>
${ctx.c.uiForm({
    upload: true,
    action: ctx.url.pathname,
    class: 'upload-bitstream',
    body: html`${bundles.length ? ctx.c.uiSelect({
      name: 'bundle', label: t('ng:item.bitstreams.upload.bundle'), value: selected, empty: '',
      options: bundles.map((b) => [b.uuid, b.name]),
    }) : html`<p class="ui-alert">${t('ng:item.bitstreams.upload.bundles.empty')}</p>`}
${ctx.c.uiText({ name: 'newBundle', label: t('ng:item.bitstreams.upload.bundle.new'), hint: t('edit.upload.newbundle.hint') })}
${ctx.c.uiFile({ name: 'file', label: t('edit.upload.file'), required: true, maxBytes: max })}`,
    actions: html`<div class="ui-actions"><button type="submit" class="button">${t('ng:item.edit.bitstreams.upload-button')}</button>
<a class="button secondary" href="${back}">${t('ng:item.bitstreams.upload.cancel')}</a></div>`,
  })}
<p class="muted">${t('ui.file.max', { size: formatBytes(max) })}</p>`,
  });
}

export function registerBitstreams(app) {
  app.pageScript('edit-bitstreams', new URL('./bitstreams.js', import.meta.url));
  app.route('/items/:id/edit/bitstreams', bitstreamsTab, { methods: ['POST'], cache: false });
  app.route('/items/:id/bitstreams/new', uploadPage, { methods: ['POST'], cache: false });
}
