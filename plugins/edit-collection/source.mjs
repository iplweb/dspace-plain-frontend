// The collection's "Content Source" tab (collection-source and its controls):
// OAI harvesting settings and the harvest script, with Angular's REST calls:
//   settings  GET/PUT /api/core/collections/<id>/harvester
//             { harvest_type, oai_source, oai_set_id ('all' for none), metadata_config_id }
//   test      "harvest" -g -a <oai source> -i <set>
//   import    "harvest" -r -c <collection uuid>
//   reset     "harvest" -o -c <collection uuid>

import { html, raw } from '../../src/core/html.mjs';
import { failure, processHref, runScript } from '../edit-item/common.mjs';
import { comcolEditPage, loadComcol } from '../edit-community/comcol.mjs';

export const HARVEST_TYPES = ['METADATA_ONLY', 'METADATA_AND_REF', 'METADATA_AND_BITSTREAMS'];

/** ContentSourceSetSerializer: an empty set id is "all". */
export function setId(value) {
  return value ? value : 'all';
}

/** The PUT body of the harvester settings (ContentSource serialized). */
export function harvesterBody(values) {
  if (!values.enabled) {
    return { harvest_type: 'NONE', oai_source: null, oai_set_id: null, metadata_config_id: null };
  }
  return {
    harvest_type: values.harvestType,
    oai_source: values.oaiSource,
    oai_set_id: setId(values.oaiSetId),
    metadata_config_id: values.metadataConfigId,
  };
}

function readSource(form, configs) {
  const values = {
    enabled: form.get('enabled') === 'on',
    oaiSource: (form.get('oaiSource') ?? '').trim(),
    oaiSetId: (form.get('oaiSetId') ?? '').trim(),
    metadataConfigId: form.get('metadataConfigId') ?? '',
    harvestType: form.get('harvestType') ?? 'METADATA_ONLY',
  };
  const errors = {};
  if (values.enabled) {
    if (!values.oaiSource) {
      errors.oaiSource = 'ng:collection.edit.tabs.source.form.errors.oaiSource.required';
    }
    if (!configs.some((c) => c.id === values.metadataConfigId)) {
      values.metadataConfigId = configs[0]?.id ?? '';
    }
    if (!HARVEST_TYPES.includes(values.harvestType)) {
      values.harvestType = 'METADATA_ONLY';
    }
  }
  return { values, errors };
}

async function sourceTab(ctx) {
  const { dso, can } = await loadComcol(ctx, 'collection');
  const { t } = ctx;
  const path = `/api/core/collections/${dso.uuid}/harvester`;
  const current = (await ctx.api.get(path)).body ?? {};
  const configs = current._embedded?.harvestermetadata?.configs ?? [];
  let values = {
    enabled: current.harvest_type && current.harvest_type !== 'NONE',
    oaiSource: current.oai_source ?? '',
    oaiSetId: current.oai_set_id === 'all' ? '' : current.oai_set_id ?? '',
    metadataConfigId: current.metadata_config_id ?? configs[0]?.id ?? '',
    harvestType: current.harvest_type && current.harvest_type !== 'NONE' ? current.harvest_type : 'METADATA_ONLY',
  };
  let errors = {};
  let error = null;
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const op = form.get('op') ?? 'save';
    if (op === 'save') {
      ({ values, errors } = readSource(form, configs));
      if (!Object.keys(errors).length) {
        const r = await ctx.api.put(path, harvesterBody(values));
        if (r.ok) {
          ctx.flash(`${t('ng:collection.edit.tabs.source.notifications.saved.title')}: ${t('ng:collection.edit.tabs.source.notifications.saved.content')}`, 'success');
          ctx.redirect(ctx.url.pathname);
        }
        error = failure(ctx, r, 'ng:collection.edit.tabs.source.notifications.invalid.title');
      } else {
        error = `${t('ng:collection.edit.tabs.source.notifications.invalid.title')}: ${t('ng:collection.edit.tabs.source.notifications.invalid.content')}`;
      }
    } else {
      const parameters = {
        test: [{ name: '-g' }, { name: '-a', value: current.oai_source ?? '' }, { name: '-i', value: setId(current.oai_set_id === 'all' ? '' : current.oai_set_id) }],
        import: [{ name: '-r' }, { name: '-c', value: dso.uuid }],
        reset: [{ name: '-o' }, { name: '-c', value: dso.uuid }],
      }[op];
      if (!parameters) {
        ctx.fail(400);
      }
      const r = await runScript(ctx, 'harvest', parameters);
      if (!r.ok || r.body?.processId === undefined) {
        ctx.flash(failure(ctx, r, `ng:collection.source.controls.${op}.submit.error`), 'error');
        ctx.redirect(ctx.url.pathname);
      }
      ctx.flash(t(`ng:collection.source.controls.${op}.submit.success`), 'success');
      ctx.redirect(processHref(ctx, r.body.processId));
    }
  }
  const e = (k) => (errors[k] ? t(errors[k]) : null);
  const saved = current.harvest_type && current.harvest_type !== 'NONE';
  const na = t('ng:collection.source.controls.harvest.no-information');
  const control = (op) => html`<button type="submit" class="button secondary" name="op" value="${op}">${t(`ng:collection.source.controls.${op}.submit`)}</button>`;
  const body = html`${ctx.c.uiForm({
    action: ctx.url.pathname,
    error,
    class: 'collection-source',
    body: html`${ctx.c.uiCheckbox({ name: 'enabled', label: t('ng:collection.edit.tabs.source.external'), checked: values.enabled })}
<fieldset class="source-settings"><legend class="h4">${t('ng:collection.edit.tabs.source.form.head')}</legend>
${ctx.c.uiText({ name: 'oaiSource', label: t('ng:collection.edit.tabs.source.form.oaiSource'), value: values.oaiSource, error: e('oaiSource'), placeholder: 'https://' })}
${ctx.c.uiText({ name: 'oaiSetId', label: t('ng:collection.edit.tabs.source.form.oaiSetId'), value: values.oaiSetId })}
${ctx.c.uiSelect({ name: 'metadataConfigId', label: t('ng:collection.edit.tabs.source.form.metadataConfigId'), value: values.metadataConfigId, options: configs.map((c) => [c.id, c.label]) })}
<fieldset class="ui-radios"><legend>${t('ng:collection.edit.tabs.source.form.harvestType')}</legend>
${HARVEST_TYPES.map((type) => html`<label><input type="radio" name="harvestType" value="${type}"${values.harvestType === type ? raw(' checked') : ''}> ${t(`ng:collection.edit.tabs.source.form.options.harvestType.${type}`)}</label>`)}
</fieldset></fieldset>`,
    actions: html`<div class="ui-actions"><a class="button secondary" href="${ctx.url.pathname}">${t('ng:item.edit.metadata.discard-button')}</a>
<button type="submit" class="button" name="op" value="save">${t('ng:item.edit.metadata.save-button')}</button></div>`,
  })}
${saved ? html`<section class="harvest-controls"><h3 class="h4">${t('ng:collection.source.controls.head')}</h3>
<dl class="ui-dl"><dt>${t('ng:collection.source.controls.harvest.status')}</dt><dd>${current.harvest_status ?? na}</dd>
<dt>${t('ng:collection.source.controls.harvest.start')}</dt><dd>${current.harvest_start_time ?? na}</dd>
<dt>${t('ng:collection.source.controls.harvest.last')}</dt><dd>${current.last_harvested ?? na}</dd>
<dt>${t('ng:collection.source.controls.harvest.message')}</dt><dd>${current.harvest_message ?? na}</dd></dl>
<form method="post" action="${ctx.url.pathname}" class="ui-actions"><input type="hidden" name="_token" value="${ctx.session.formToken}">
${control('test')} ${control('import')} ${control('reset')}</form></section>` : ''}`;
  return comcolEditPage(ctx, 'collection', dso, can, { tab: 'source', body, status: error ? 422 : undefined });
}

export function registerSource(app) {
  app.route('/collections/:id/edit/source', sourceTab, { methods: ['POST'], cache: false });
}
