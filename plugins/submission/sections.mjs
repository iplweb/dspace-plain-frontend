// The sections of a submission, by section type (dspace-angular's
// src/app/submission/sections/*). Each type has:
//
//   load(ctx, env, s)          extra REST data the section needs (its configuration, …)
//   render(ctx, env, s)        the section's HTML inside the one big submission form
//   ops(ctx, env, s, form)     JSON Patch operations for the posted form (as Angular's)
//
// env: { kind, id, submission, item, collection, data (all sections' data),
//        scope, errors (Map path -> [message]), typeValues, readOnly }
// s:   { id, type, header, mandatory, config, data, readOnly, errors, generic }

import { html, raw } from '../../src/core/html.mjs';
import { meta } from '../../src/core/api.mjs';
import { formatBytes } from '../../src/ui/index.mjs';
import { accessConditionLabel } from '../common/access-conditions.mjs';
import { safeHtml } from '../common/sanitize.mjs';
import { autosaveSettings, fieldTriggers } from './autosave.mjs';
import { renderFormFields } from './fields.mjs';
import { readGroup } from './group.mjs';
import { formTexts, translateEntries } from './form-texts.mjs';
import { fieldValues, parseForm, readField } from './model.mjs';
import {
  accessConditions, accessConditionsChanged, chosenPrimary, formSectionOps, primaryOps,
} from './patch.mjs';
import {
  allEntries, config, relative, vocabulary,
} from './rest.mjs';

/** Translates a DSpace validation message key ("error.validation.required"). */
export function errorText(ctx, message) {
  const key = `ng:${message}`;
  const text = ctx.t(key);
  return text === key ? message : text;
}

/**
 * The errors of a submission object by section: { generic: [texts], byPath: Map(path -> [messages]) }.
 */
export function sectionErrors(errors, sectionId) {
  const prefix = `/sections/${sectionId}`;
  const generic = [];
  const byPath = new Map();
  for (const error of errors ?? []) {
    for (const path of error.paths ?? []) {
      if (path === prefix) {
        generic.push(error.message);
      } else if (path.startsWith(`${prefix}/`)) {
        const rest = path.slice(prefix.length + 1);
        byPath.set(rest, [...(byPath.get(rest) ?? []), error.message]);
      }
    }
  }
  return { generic, byPath };
}

// ---- submission-form -------------------------------------------------------

/** Field errors of a form section: field key -> [texts] (paths "<metadata>[/<index>]"). */
function formFieldErrors(ctx, s) {
  const out = new Map();
  for (const [path, messages] of s.errors.byPath) {
    const metadata = path.split('/')[0];
    const field = s.parsed.fields.find((f) => f.metadata.includes(metadata));
    if (!field) {
      s.errors.generic.push(...messages);
      continue;
    }
    const texts = messages.map((m) => (m === 'error.validation.required' && field.mandatoryMessage
      ? field.mandatoryMessage : errorText(ctx, m)));
    out.set(field.key, [...new Set([...(out.get(field.key) ?? []), ...texts])]);
  }
  return out;
}

const formSection = {
  async load(ctx, env, s) {
    const translate = formTexts(ctx);
    s.parsed = parseForm(s.config, {
      scope: env.scope, readOnly: s.readOnly, security: env.security, translate,
      licenses: ctx.config.licenses ?? [], licenseLanguage: ctx.config.languages?.[0] ?? null,
    });
    s.entries = new Map();
    s.hierarchical = new Map();
    const all = s.parsed.fields.flatMap((f) => [f, ...(f.group ?? [])]);
    await Promise.all(all.filter((f) => f.vocabulary).map(async (f) => {
      const voc = await vocabulary(ctx.api, f.vocabulary);
      s.hierarchical.set(f.key, Boolean(voc?.hierarchical));
      if ((f.kind === 'dropdown' || f.kind === 'list') && !voc?.hierarchical) {
        s.entries.set(f.key, translateEntries(await allEntries(ctx.api, f.vocabulary), translate));
      }
    }));
  },
  render(ctx, env, s) {
    return renderFormFields(ctx, s.id, s.parsed, s.data, {
      errorsByField: env.showErrors ? formFieldErrors(ctx, s) : new Map(),
      autosaveByField: fieldTriggers(autosaveSettings(ctx.config), s, env.showErrors),
      entriesByField: s.entries,
      hierarchicalByField: s.hierarchical,
      typeValues: env.typeValues,
      typeField: env.typeField,
      rowSlot: s.readOnly ? null : { kind: env.kind, id: env.id },
    });
  },
  /** Posted values of every field, before the operations (type-bind needs all sections first). */
  read(ctx, env, s, form) {
    const posted = new Map();
    s.invalid = [];
    s.invalidGroups = [];
    for (const field of s.parsed.fields) {
      if (field.readOnly || field.kind === 'relation') {
        continue;
      }
      if (field.group) {
        const action = env.rowAction?.section === s.id && env.rowAction.key === field.key ? env.rowAction : null;
        const { rows, invalid } = readGroup(field, s.id, form, action);
        if (invalid) {
          s.invalidGroups.push(field);
          continue; // a row without its mandatory value (or a bad date): leave the stored values
        }
        posted.set(field.key, rows);
        continue;
      }
      const { values, invalid } = readField(field, s.id, form);
      if (values === null) {
        continue; // a licence left as it is ("other")
      }
      if (invalid) {
        s.invalid.push(field);
        continue; // a date that is not one: leave the stored value
      }
      posted.set(field.key, values);
    }
    s.posted = posted;
    return posted;
  },
  ops(ctx, env, s) {
    if (s.readOnly || !s.posted) {
      return [];
    }
    return formSectionOps(s.id, s.parsed.fields, s.data, s.posted, env.typeValues);
  },
};

// ---- upload ----------------------------------------------------------------

/** The title of a file as the upload section shows it (first field of the file form). */
export function fileTitle(s, file) {
  const key = s.config?._embedded?.metadata?.rows?.[0]?.fields?.[0]?.selectableMetadata?.[0]?.metadata ?? 'dc.title';
  return file.metadata?.[key]?.[0]?.value ?? file.metadata?.['dc.title']?.[0]?.value ?? file.uuid;
}

/** Access condition badges (ds-submission-section-upload-access-conditions). */
export function accessBadges(ctx, conditions) {
  return html`${(conditions ?? []).map((c) => {
    if (c.name === 'lease') {
      return html`<span class="subm-badge">${ctx.t('subm.access.lease', { name: c.name, date: (c.endDate ?? '').slice(0, 10) })}</span> `;
    }
    if (c.name === 'embargo') {
      return html`<span class="subm-badge dark">${ctx.t('subm.access.embargo', { name: c.name, date: (c.startDate ?? '').slice(0, 10) })}</span> `;
    }
    return html`<span class="subm-badge">${accessConditionLabel(ctx.t, c.name)} ${(c.startDate ?? '').slice(0, 10)} ${(c.endDate ?? '').slice(0, 10)}</span> `;
  })}`;
}

const uploadSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const files = s.data?.files ?? [];
    const primary = s.data?.primary ?? null;
    const generic = env.showErrors ? s.errors.generic.map((m) => errorText(ctx, m)) : [];
    const options = s.config?.accessConditionOptions ?? [];
    return html`<div class="subm-alert info">${raw(t('ng:submission.sections.upload.info'))}</div>
${generic.map((e) => html`<div class="subm-alert error" role="alert">${e}</div>`)}
${s.readOnly ? '' : html`<input type="hidden" name="up.${s.id}.shown" value="1"><div class="subm-dropzone" data-dropzone>
<label for="subm-file">${t('ng:submission.sections.upload.drop-message')}</label>
<input type="file" name="file" id="subm-file" multiple data-max-bytes="${ctx.limits.fileBytes}" data-too-large="${t('ui.file.too-large', { size: formatBytes(ctx.limits.fileBytes) })}">
<button type="submit" class="button secondary" name="_action" value="upload" formnovalidate>${t('subm.upload')}</button>
</div>`}
${files.length ? html`<div class="subm-alert warning">${t(`ng:submission.sections.upload.header.policy.default.${options.length ? 'withlist' : 'nolist'}`, { collectionName: env.collection?.name ?? '' })}</div>` : ''}
${files.length ? html`<p class="subm-files-head"><strong>${t('ng:bitstream.edit.form.primaryBitstream.label')}</strong></p>
<ul class="subm-files">${files.map((file) => {
    const title = fileTitle(s, file);
    const isPrimary = primary === file.uuid;
    const description = file.metadata?.['dc.description']?.[0]?.value;
    return html`<li class="subm-file">
<label class="subm-primary" title="${t(isPrimary ? 'ng:submission.sections.upload.primary.remove' : 'ng:submission.sections.upload.primary.make', { fileName: title })}"><input type="checkbox" name="up.${s.id}.primary" value="${file.uuid}"${isPrimary ? raw(' checked') : ''}${s.readOnly ? raw(' disabled') : ''} data-primary><span class="visually-hidden">${t(isPrimary ? 'ng:submission.sections.upload.primary.remove' : 'ng:submission.sections.upload.primary.make', { fileName: title })}</span></label>
<div class="subm-file-view">
<h3>${title} <span class="muted">(${formatBytes(file.sizeBytes ?? 0)})</span></h3>
${description ? html`<p>${description.length > 150 ? `${description.slice(0, 150)}…` : description}</p>` : ''}
${file.format?.shortDescription ? html`<div>${t('ng:admin.registries.bitstream-formats.edit.head', { format: file.format.shortDescription }) === 'ng:admin.registries.bitstream-formats.edit.head' ? html`${t('subm.file.format')}: ${file.format.shortDescription}` : t('ng:admin.registries.bitstream-formats.edit.head', { format: file.format.shortDescription })}</div>` : ''}
${file.checkSum ? html`<div class="muted">Checksum ${file.checkSum.checkSumAlgorithm}: ${file.checkSum.value}</div>` : ''}
<div>${accessBadges(ctx, file.accessConditions)}</div>
</div>
<div class="subm-file-actions">
<a class="button small secondary" href="/_subm/files/${file.uuid}" title="${t('ng:submission.sections.upload.download.title')}">${t('ng:submission.sections.upload.download.title')}</a>
${s.readOnly ? '' : html`<button type="submit" class="button small secondary" name="_action" value="file:${s.id}:${file.uuid}" formnovalidate aria-label="${t('ng:submission.sections.upload.edit.title')} ${title}">${t('ng:submission.sections.upload.edit.title')}</button>
<button type="submit" class="button small danger" name="_action" value="filedel:${s.id}:${file.uuid}" formnovalidate data-confirm="${t('ng:submission.sections.upload.delete.confirm.info')}" aria-label="${t('ng:submission.sections.upload.delete.confirm.title')} ${title}">${t('ng:submission.sections.upload.delete.submit')}</button>`}
</div>
</li>`;
  })}</ul>` : html`<p class="subm-nofiles muted">${t('ng:submission.sections.upload.no-file-uploaded')}</p>`}`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly) {
      return [];
    }
    if (form.get(`up.${s.id}.shown`) !== '1') {
      return []; // not this form (e.g. a confirmation page)
    }
    const checked = form.getAll(`up.${s.id}.primary`);
    const current = s.data?.primary ?? null;
    const files = (s.data?.files ?? []).map((f) => f.uuid);
    const wanted = chosenPrimary(current, checked.filter((u) => files.includes(u)));
    return primaryOps(`/sections/${s.id}/primary`, current, wanted);
  },
};

// ---- license -----------------------------------------------------------------

const licenseSection = {
  async load(ctx, env, s) {
    const collection = env.collection?.uuid;
    if (!collection) {
      s.licenseText = '';
      return;
    }
    // Angular: collectionDataService.findById(collectionId, followLink('license')) -> license.text
    const r = await ctx.api.get(`/api/core/collections/${collection}/license`);
    s.licenseText = r.ok ? (r.body?.text ?? '') : '';
  },
  render(ctx, env, s) {
    const { t } = ctx;
    const granted = Boolean(s.data?.granted);
    const notGranted = env.showErrors && s.errors.generic.length > 0;
    const id = `f-${s.id}-granted`;
    // Angular: <span class="preserve-line-breaks" [innerHTML]="licenseText$ | async"> (HTML, line breaks kept)
    return html`<div class="subm-license-text">${safeHtml(s.licenseText)}</div>
<div class="ui-field ui-check${notGranted ? ' has-error' : ''}">
<input type="hidden" name="lic.${s.id}.shown" value="1">
<input type="checkbox" name="lic.${s.id}.granted" id="${id}" value="true"${granted ? raw(' checked') : ''}${s.readOnly ? raw(' disabled') : ''}>
<label for="${id}">${t('ng:submission.sections.license.granted-label')}</label>
${notGranted ? html`<div class="ui-note"><span class="ui-error">${t('ng:submission.sections.license.notgranted')}</span></div>` : ''}
</div>`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly || form.get(`lic.${s.id}.shown`) !== '1') {
      return [];
    }
    const wanted = form.get(`lic.${s.id}.granted`) === 'true';
    const granted = Boolean(s.data?.granted);
    if (wanted === granted) {
      return [];
    }
    // SectionLicenseComponent.onChange: add "granted" ("true"), or remove it
    return wanted
      ? [{ op: 'add', path: `/sections/${s.id}/granted`, value: 'true' }]
      : [{ op: 'remove', path: `/sections/${s.id}/granted` }];
  },
};

// ---- Creative Commons ---------------------------------------------------------

/** The Creative Commons license URL for the chosen answers (rightsByQuestions), or null. */
export async function ccLicenseLink(api, license, answers) {
  if (!license || license.fields?.some((f) => !answers[f.id])) {
    return null;
  }
  const params = new URLSearchParams({ license: license.id });
  for (const field of license.fields ?? []) {
    params.set(`answer_${field.id}`, answers[field.id]);
  }
  const r = await api.get(`/api/config/submissioncclicenseUrls/search/rightsByQuestions?${params}`);
  return r.ok ? r.body?.url ?? null : null;
}

const ccSection = {
  async load(ctx, env, s) {
    const body = await config(ctx.api, '/api/config/submissioncclicenses?page=0&size=100');
    s.licenses = body?._embedded?.submissioncclicenses ?? [];
    // the choice in progress travels in the query string (the form posts it back)
    const pick = env.query?.get(`cc.${s.id}.license`) ?? '';
    s.license = s.licenses.find((l) => l.id === pick) ?? null;
    s.answers = {};
    for (const field of s.license?.fields ?? []) {
      const v = env.query?.get(`cc.${s.id}.f.${field.id}`);
      if (v) {
        s.answers[field.id] = v;
      }
    }
    const jurisdiction = await config(ctx.api, '/api/config/properties/cc.license.jurisdiction');
    s.defaultJurisdiction = jurisdiction?.values?.[0];
    if (s.license && s.defaultJurisdiction !== undefined && s.defaultJurisdiction !== 'none'
      && s.license.fields?.some((f) => f.id === 'jurisdiction') && !s.answers.jurisdiction) {
      s.answers.jurisdiction = s.defaultJurisdiction;
    }
    s.link = await ccLicenseLink(ctx.api, s.license, s.answers);
  },
  render(ctx, env, s) {
    const { t } = ctx;
    const stored = s.data?.uri ?? null;
    const generic = env.showErrors ? s.errors.generic.map((m) => errorText(ctx, m)) : [];
    const fieldControl = (field) => {
      const name = `cc.${s.id}.f.${field.id}`;
      const chosen = s.answers[field.id] ?? '';
      const locked = field.id === 'jurisdiction' && s.defaultJurisdiction !== undefined && s.defaultJurisdiction !== 'none';
      if ((field.enums ?? []).length > 5) {
        return html`<select name="${name}" aria-label="${field.label}"${locked ? raw(' disabled') : ''} data-autosubmit>
<option value="">${t('ng:submission.sections.ccLicense.option.select')}</option>
${field.enums.map((o) => html`<option value="${o.id}"${o.id === chosen ? raw(' selected') : ''}>${o.label}</option>`)}
</select>`;
      }
      return html`${(field.enums ?? []).map((o) => html`<label class="subm-option"><input type="radio" name="${name}" value="${o.id}"${o.id === chosen ? raw(' checked') : ''} data-autosubmit> ${o.label}</label>`)}`;
    };
    return html`${generic.map((e) => html`<div class="subm-alert error" role="alert">${e}</div>`)}
${stored ? html`<p>${t('ng:submission.sections.ccLicense.link')} <a href="${stored}" target="_blank" rel="noopener noreferrer">${stored}</a></p>` : ''}
${s.licenses.length ? html`<div class="ui-field"><label for="cc-${s.id}">${t('ng:submission.sections.ccLicense.type')}</label>
<select name="cc.${s.id}.license" id="cc-${s.id}" data-autosubmit>
<option value="">${t(stored ? 'ng:submission.sections.ccLicense.change' : 'ng:submission.sections.ccLicense.select')}</option>
${s.licenses.map((l) => html`<option value="${l.id}"${l.id === s.license?.id ? raw(' selected') : ''}>${l.name}</option>`)}
</select></div>` : html`<p class="muted">${t('ng:submission.sections.ccLicense.none')}</p>`}
${s.license ? html`${(s.license.fields ?? []).map((field) => html`<fieldset class="subm-cc-field"><legend>${field.label}</legend>
${field.description ? html`<details><summary>?</summary><div>${raw(String(field.description).replace(/<(?!\/?(p|a|br|strong|em|ul|li)\b)[^>]*>/gi, ''))}</div></details>` : ''}
${fieldControl(field)}</fieldset>`)}` : ''}
<p class="js-hide"><button type="submit" class="button small secondary" name="_action" value="cc:${s.id}" formnovalidate>${t('subm.cc.apply')}</button></p>
${s.link ? html`<div class="subm-cc-link"><div>${t('ng:submission.sections.ccLicense.link')}</div>
<a href="${s.link}" target="_blank" rel="noopener noreferrer">${s.link}</a>
<input type="hidden" name="cc.${s.id}.link" value="${s.link}">
<label class="subm-option"><input type="checkbox" name="cc.${s.id}.accepted" value="true"${stored === s.link ? raw(' checked') : ''}> ${t('ng:submission.sections.ccLicense.confirmation')}</label></div>` : ''}
${stored && !s.link ? html`<input type="hidden" name="cc.${s.id}.keep" value="1">` : ''}`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly) {
      return [];
    }
    const stored = s.data?.uri ?? null;
    const link = form.get(`cc.${s.id}.link`);
    const accepted = form.get(`cc.${s.id}.accepted`) === 'true';
    const path = `/sections/${s.id}/uri`;
    if (link && accepted && link !== stored) {
      return [{ op: 'add', path, value: link }];
    }
    if (link && !accepted && stored) {
      return [{ op: 'remove', path }];
    }
    return [];
  },
};

// ---- access conditions of the item (accessCondition) -------------------------

/** Rows of access conditions as the form posted them (prefix ac.<scope>). */
export function postedAccessRows(form, prefix) {
  const names = form.getAll(`${prefix}.name`);
  const starts = form.getAll(`${prefix}.start`);
  const ends = form.getAll(`${prefix}.end`);
  return names.map((name, i) => ({ name, startDate: starts[i] ?? '', endDate: ends[i] ?? '' })).filter((r) => r.name);
}

/** Repeatable rows: access condition type, "grant access from", "grant access until". */
export function accessRows(ctx, prefix, options, conditions, { labels = 'accesses', readOnly = false, errors = [] } = {}) {
  const { t } = ctx;
  const k = (s) => t(`ng:submission.sections.${labels}.form.${s}`);
  const rows = [...(conditions ?? [])];
  if (!rows.length || !readOnly) {
    rows.push({ name: '', startDate: '', endDate: '' });
  }
  const row = (c, i) => {
    const option = options.find((o) => o.name === c.name);
    const err = errors.filter((e) => e.index === i).map((e) => k(e.key));
    return html`<div class="ui-row subm-access-row${err.length ? ' has-error' : ''}" data-repeat-row data-access-row>
<label>${k('access-condition-label')}
<select name="${prefix}.name"${readOnly ? raw(' disabled') : ''}>
<option value=""></option>
${options.map((o) => html`<option value="${o.name}"${o.name === c.name ? raw(' selected') : ''} data-start="${o.hasStartDate ? (o.maxStartDate ?? '').slice(0, 10) || '1' : ''}" data-end="${o.hasEndDate ? (o.maxEndDate ?? '').slice(0, 10) || '1' : ''}">${accessConditionLabel(ctx.t, o.name)}</option>`)}
</select></label>
<label data-access-start${option && !option.hasStartDate ? raw(' hidden') : ''}>${k('from-label')}
<input type="date" name="${prefix}.start" value="${(c.startDate ?? '').slice(0, 10)}"${option?.maxStartDate ? html` max="${option.maxStartDate.slice(0, 10)}"` : ''}${readOnly ? raw(' readonly') : ''}></label>
<label data-access-end${option && !option.hasEndDate ? raw(' hidden') : ''}>${k('until-label')}
<input type="date" name="${prefix}.end" value="${(c.endDate ?? '').slice(0, 10)}"${option?.maxEndDate ? html` max="${option.maxEndDate.slice(0, 10)}"` : ''}${readOnly ? raw(' readonly') : ''}></label>
${readOnly ? '' : html`<button type="button" class="ui-remove js-only" data-repeat-remove aria-label="${t('ng:form.remove')}" title="${t('ng:form.remove')}">×</button>`}
${err.map((e) => html`<span class="ui-error">${e}</span>`)}
</div>`;
  };
  return html`<div class="subm-access" data-repeat>
<p class="ui-hint">${k('access-condition-hint')}</p>
${rows.map(row)}
${readOnly ? '' : html`<template data-repeat-template>${row({ name: '', startDate: '', endDate: '' }, 'N')}</template>
<button type="button" class="button small secondary js-only" data-repeat-add>${t('ng:form.add')}</button>`}
</div>`;
}

const accessSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const options = s.config?.accessConditionOptions ?? [];
    const discoverable = s.data?.discoverable !== false;
    const generic = env.showErrors ? s.errors.generic.map((m) => errorText(ctx, m)) : [];
    return html`${generic.map((e) => html`<div class="subm-alert error" role="alert">${e}</div>`)}
<input type="hidden" name="acc.${s.id}.shown" value="1">
${s.config?.canChangeDiscoverable ? html`<div class="ui-field ui-check">
<input type="checkbox" name="acc.${s.id}.discoverable" id="acc-${s.id}-disc" value="true"${discoverable ? raw(' checked') : ''}${s.readOnly ? raw(' disabled') : ''}>
<label for="acc-${s.id}-disc">${t('ng:submission.sections.accesses.form.discoverable-label')}</label>
<div class="ui-note"><span class="ui-hint">${t('ng:submission.sections.accesses.form.discoverable-description')}</span></div></div>` : ''}
${accessRows(ctx, `acc.${s.id}.ac`, options, s.data?.accessConditions, { readOnly: s.readOnly, errors: s.accessErrors ?? [] })}`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly || form.get(`acc.${s.id}.shown`) !== '1') {
      return [];
    }
    const ops = [];
    if (s.config?.canChangeDiscoverable) {
      const wanted = form.get(`acc.${s.id}.discoverable`) === 'true';
      if (wanted !== (s.data?.discoverable !== false)) {
        ops.push({ op: 'replace', path: `/sections/${s.id}/discoverable`, value: wanted });
      }
    }
    const rows = postedAccessRows(form, `acc.${s.id}.ac`);
    const { conditions, errors } = accessConditions(rows, s.config?.accessConditionOptions ?? []);
    s.accessErrors = errors;
    if (errors.length) {
      env.warnings.push(ctx.t('ng:submission.sections.accesses.form.date-required'));
      return ops;
    }
    if (accessConditionsChanged(s.data?.accessConditions, conditions)) {
      ops.push({ op: 'add', path: `/sections/${s.id}/accessConditions`, value: conditions });
    }
    return ops;
  },
};

// ---- identifiers (read only) -----------------------------------------------------

const identifiersSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const data = s.data ?? {};
    const shown = (data.identifiers ?? []).filter((i) => (data.displayTypes ?? []).includes(i.identifierType) && i.value);
    if (!data.identifiers) {
      return '';
    }
    return html`<div><span>${t('ng:submission.sections.identifiers.info')}</span>
<ul>${shown.map((i) => html`<li>${t(`ng:submission.sections.identifiers.${i.identifierType}_label`)} ${i.value}</li>`)}</ul></div>`;
  },
};

// ---- COAR Notify -------------------------------------------------------------------

const coarSection = {
  async load(ctx, env, s) {
    const body = await config(ctx.api, '/api/config/submissioncoarnotifyconfigs');
    const first = body?._embedded?.submissioncoarnotifyconfigs?.[0];
    s.patterns = first?.patterns ?? [];
    s.services = new Map();
    await Promise.all(s.patterns.map(async (p) => {
      const r = await ctx.api.get(`/api/ldn/ldnservices/search/byInboundPattern?pattern=${encodeURIComponent(p.pattern)}`);
      const services = (r.ok ? r.body?._embedded?.ldnservices : []) ?? [];
      s.services.set(p.pattern, services.filter((sv) => (sv.notifyServiceInboundPatterns ?? []).some((ip) => ip.pattern === p.pattern)));
    }));
  },
  render(ctx, env, s) {
    const { t } = ctx;
    if (!s.patterns.length) {
      return html`<p class="muted">${t('ng:submission.section.section-coar-notify.info.no-pattern')}</p>`;
    }
    const errorsFor = (pattern) => [...s.errors.byPath].filter(([p]) => p.startsWith(pattern)).flatMap(([, m]) => m);
    return html`<input type="hidden" name="coar.${s.id}.shown" value="1">${s.patterns.map((p) => {
      const services = s.services.get(p.pattern) ?? [];
      const chosen = (s.data?.[p.pattern] ?? []).map(String);
      const rows = chosen.length ? [...chosen] : [''];
      if (p.multipleRequest && chosen.length && !s.readOnly) {
        rows.push('');
      }
      const errs = env.showErrors ? errorsFor(p.pattern) : [];
      return html`<div class="ui-field subm-coar${errs.length ? ' has-error' : ''}">
<label>${t(`ng:submission.section.section-coar-notify.control.${p.pattern}.label`)}</label>
${services.length ? rows.map((value) => html`<select name="coar.${s.id}.${p.pattern}"${s.readOnly ? raw(' disabled') : ''}>
<option value="">${t('ng:submission.section.section-coar-notify.dropdown.select-none')}</option>
${services.map((sv) => html`<option value="${sv.id}"${String(sv.id) === value ? raw(' selected') : ''}>${sv.name}</option>`)}
</select>
${(() => {
    const sv = services.find((x) => String(x.id) === value);
    return sv ? html`<div class="ui-note"><span class="ui-hint">${t('ng:submission.section.section-coar-notify.selection.description')} ${sv.description || t('ng:submission.section.section-coar-notify.selection.no-description')}</span></div>` : '';
  })()}`) : html`<p class="muted">${t('ng:submission.section.section-coar-notify.dropdown.no-data')}</p>`}
<div class="ui-note"><span class="ui-hint">${t('ng:submission.section.section-coar-notify.small.notification', { pattern: p.pattern })}</span>
${errs.map((m) => html`<span class="ui-error">${errorText(ctx, m)}</span>`)}</div>
</div>`;
    })}`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly || form.get(`coar.${s.id}.shown`) !== '1') {
      return [];
    }
    const ops = [];
    for (const p of s.patterns ?? []) {
      const before = (s.data?.[p.pattern] ?? []).map(String);
      const after = form.getAll(`coar.${s.id}.${p.pattern}`).filter(Boolean);
      const wanted = p.multipleRequest ? [...new Set(after)] : after.slice(0, 1);
      if (JSON.stringify(before) === JSON.stringify(wanted)) {
        continue;
      }
      // Angular: remove /<pattern>/<index> for a replaced service, add /<pattern>/- [id]
      before.map((v, i) => i).reverse().forEach((i) => ops.push({ op: 'remove', path: `/sections/${s.id}/${p.pattern}/${i}` }));
      wanted.forEach((id) => ops.push({ op: 'add', path: `/sections/${s.id}/${p.pattern}/-`, value: [Number(id) || id] }));
    }
    return ops;
  },
};

// ---- duplicates (read only) ------------------------------------------------------

const duplicatesSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const dupes = s.data?.potentialDuplicates ?? [];
    if (!dupes.length) {
      return html`<div class="subm-alert success">${t('ng:submission.sections.duplicates.none')}</div>`;
    }
    return html`<div class="subm-alert warning">${t('ng:submission.sections.duplicates.detected')}</div>
${dupes.map((d) => html`<div class="subm-duplicate">
<a target="_blank" href="/items/${d.uuid}">${d.title}</a>
${Object.entries(d.metadata ?? {}).flatMap(([key, values]) => values.map((v) => html`<div>${t(`ng:item.preview.${key}`) === `ng:item.preview.${key}` ? key : t(`ng:item.preview.${key}`)} ${v.value}</div>`))}
${d.workspaceItemId ? html`<p>${t('ng:submission.sections.duplicates.in-workspace')}</p>` : ''}
${d.workflowItemId ? html`<p>${t('ng:submission.sections.duplicates.in-workflow')}</p>` : ''}
</div>`)}`;
  },
};

// ---- publisher policies (Open Policy Finder, formerly SHERPA/RoMEO) --------------

function infoRows(rows) {
  return html`<dl class="subm-dl">${rows.filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
}

const opfSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const k = (key) => t(`ng:submission.sections.jisc.${key}`);
    const opf = s.data?.opfResponse ?? s.data?.sherpaResponse;
    if (!s.data || !Object.keys(s.data).length || !opf) {
      return html`<div class="subm-alert info">${t('ng:submission.sections.jisc-policy.title-empty')}</div>`;
    }
    if (opf.error) {
      return html`<div class="subm-alert error">${opf.message || k('error.message')}</div>`;
    }
    const version = (v) => html`<details class="subm-opf-version"><summary>${v.articleVersion ?? ''} ${k('publisher.policy.version')}
— ${v.embargo?.amount ? `${v.embargo.amount} ${v.embargo.units?.[0] ?? ''}` : k('publisher.policy.noembargo')}
— ${v.locations?.length ? `${v.locations[0]}${v.locations.length > 1 ? ` +${v.locations.length - 1}` : ''}` : k('publisher.policy.nolocation')}</summary>
${infoRows([
    [k('publisher.policy.embargo'), v.embargo?.amount ? `${v.embargo.amount} ${v.embargo.units ?? ''}` : k('publisher.policy.noembargo')],
    [k('publisher.policy.license'), (v.licenses ?? []).join(', ')],
    [k('publisher.policy.prerequisites'), (v.prerequisites ?? []).join(', ')],
    [k('publisher.policy.location'), (v.locations ?? []).join(', ')],
    [k('publisher.policy.conditions'), (v.conditions ?? []).join(', ')],
  ])}</details>`;
    return html`<div class="subm-alert info">${k('publisher.policy.description')}</div>
<p><button type="submit" class="button small secondary" name="_action" value="opfrefresh:${s.id}" formnovalidate>${k('publisher.policy.refresh')}</button></p>
${(opf.journals ?? []).map((journal) => html`<details class="subm-opf" open><summary>${k('publication.information')}</summary>
${infoRows([
    [k('publication.information.title'), (journal.titles ?? []).join(', ')],
    [k('publication.information.issns'), (journal.issns ?? []).join(', ')],
    [k('publication.information.url'), journal.url ? html`<a href="${journal.url}" target="_blank" rel="noopener noreferrer">${journal.url}</a>` : ''],
    [k('publication.information.publishers'), (journal.publishers ?? []).map((p) => html`<a href="${p.uri}" target="_blank" rel="noopener noreferrer">${p.name}</a> `)],
    [k('publication.information.romeoPub'), journal.romeoPub],
    [k('publication.information.zetoPub'), journal.zetoPub],
  ])}</details>
${(journal.policies ?? []).map((policy) => html`<details class="subm-opf"><summary>${k('publisher.policy')}</summary>
${(policy.permittedVersions ?? []).map(version)}
${policy.urls ? html`<p>${k('publisher.policy.more.information')}</p><ul>${Object.entries(policy.urls).map(([u, label]) => html`<li><a href="${u}" target="_blank" rel="noopener noreferrer">${label}</a></li>`)}</ul>` : ''}
</details>`)}`)}
${opf.metadata ? html`<details class="subm-opf"><summary>${k('record.information')}</summary>${infoRows([
    [k('record.information.id'), opf.metadata.id],
    [k('record.information.date.created'), opf.metadata.dateCreated],
    [k('record.information.date.modified'), opf.metadata.dateModified],
    [k('record.information.uri'), opf.metadata.uri ? html`<a href="${opf.metadata.uri}" target="_blank" rel="noopener noreferrer">${opf.metadata.uri}</a>` : ''],
  ])}</details>` : ''}`;
  },
};

// ---- custom url -------------------------------------------------------------------------

const customUrlSection = {
  render(ctx, env, s) {
    const { t } = ctx;
    const errs = env.showErrors ? [...s.errors.generic, ...[...s.errors.byPath.values()].flat()].map((m) => errorText(ctx, m)) : [];
    const redirected = s.data?.['redirected-urls'] ?? [];
    return html`<div class="subm-alert info">${t('ng:submission.sections.custom-url.alert.info')}</div>
<div class="ui-field${errs.length ? ' has-error' : ''}"><input type="hidden" name="url.${s.id}.shown" value="1">
<input type="text" name="url.${s.id}.url" value="${s.data?.url ?? ''}" placeholder="${t('ng:submission.sections.custom-url.url.placeholder')}" aria-label="${t('ng:submission.sections.custom-url.url.placeholder')}"${s.readOnly ? raw(' readonly') : ''}>
${errs.map((e) => html`<span class="ui-error">${e}</span>`)}</div>
${redirected.length ? html`<p><strong>${t('ng:submission.sections.custom-url.label.previous-urls')}</strong></p>
<ul>${redirected.map((u, i) => html`<li>${u} ${s.readOnly ? '' : html`<label class="subm-option"><input type="checkbox" name="url.${s.id}.remove" value="${i}"> ${t('ng:submission.sections.custom-url.label.remove')}</label>`}</li>`)}</ul>` : ''}`;
  },
  ops(ctx, env, s, form) {
    if (s.readOnly || form.get(`url.${s.id}.shown`) !== '1') {
      return [];
    }
    const ops = [];
    const url = (form.get(`url.${s.id}.url`) ?? '').trim();
    const stored = s.data?.url ?? '';
    if (url !== stored) {
      ops.push({ op: 'replace', path: `/sections/${s.id}/url`, value: url });
      if (stored) {
        ops.push({ op: 'add', path: `/sections/${s.id}/redirected-urls`, value: stored });
      }
    }
    if (env.background) {
      // removals go by index, and the page keeps the old indexes after an
      // autosave: they are left to a save with a button (which reloads the page)
      return ops;
    }
    form.getAll(`url.${s.id}.remove`).map(Number).sort((a, b) => b - a)
      .forEach((i) => ops.push({ op: 'remove', path: `/sections/${s.id}/redirected-urls/${i}` }));
    return ops;
  },
};

/** Section types (SectionsType in dspace-angular). */
export const SECTION_TYPES = {
  'submission-form': formSection,
  upload: uploadSection,
  license: licenseSection,
  cclicense: ccSection,
  accessCondition: accessSection,
  identifiers: identifiersSection,
  coarnotify: coarSection,
  duplicates: duplicatesSection,
  opfPolicy: opfSection,
  sherpaPolicy: opfSection,
  'custom-url': customUrlSection,
};

/** Section types that only show information (Angular's "info" panels). */
export const INFO_TYPES = new Set(['identifiers', 'duplicates', 'opfPolicy', 'sherpaPolicy']);

export { fieldValues, meta, relative };
