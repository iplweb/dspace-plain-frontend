// The accessibility audit's summary.md (docs/accessibility-audit.md, "Reading
// the report"): one section per rule, not per page, so that one faulty
// component shows as one problem with its count, where it shows (profile ×
// variant, kinds of page) and a few distinct elements with an example page.

const IMPACT = ['critical', 'serious', 'moderate', 'minor'];

/** axe tags -> WCAG success criteria ("wcag143" -> "1.4.3") and the level. */
export function wcagOf(tags) {
  const criteria = tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => `${m[1]}.${m[2]}.${m[3]}`);
  const level = tags.includes('wcag2a') || tags.includes('wcag21a') ? 'A'
    : tags.includes('wcag2aa') || tags.includes('wcag21aa') ? 'AA'
      : tags.includes('wcag22aa') ? 'AA (2.2)'
        : tags.includes('wcag2aaa') ? 'AAA' : 'best practice';
  return { criteria, level };
}

/** Our own checks (tools/a11y/browser.py) and the level of their criterion. */
const OWN_LEVEL = { '1.3.1': 'A', '1.4.10': 'AA', '1.4.12': 'AA', '2.1.2': 'A', '2.4.1': 'A', '2.4.2': 'A', '2.4.7': 'AA' };
const LEVEL_ORDER = ['A', 'AA', 'AA (2.2)', 'AAA', 'best practice'];

const where = (r) => `${r.profile}/${r.variant}`;
const code = (s) => `\`${String(s ?? '').replaceAll('`', "'").replace(/\s+/g, ' ').slice(0, 160)}\``;

function group(results, items, keyOf) {
  const groups = new Map();
  for (const r of results) {
    for (const item of items(r)) {
      const key = keyOf(item);
      const g = groups.get(key) ?? { key, item, count: 0, where: new Set(), kinds: new Set(), examples: new Map() };
      g.count += item.count ?? 1;
      g.where.add(where(r));
      g.kinds.add(`${r.kind}${r.auth === 'logged-in' ? ' (logged in)' : ''}`);
      for (const n of item.nodes ?? [item]) {
        const target = n.target ?? n.element?.path ?? n.elements?.[0]?.path ?? '';
        // one example per profile and component (the opening tag with its
        // classes), so that each theme's case of a rule shows
        const component = `${r.profile}|${(n.html ?? target).match(/^<[^>]*>/)?.[0].replace(/ (href|src|id|value|title|aria-[a-z]+)="[^"]*"/g, '') ?? target}`;
        if (!g.examples.has(component) && g.examples.size < 8) {
          g.examples.set(component, { ...n, target, url: r.url, where: where(r) });
        }
      }
      groups.set(key, g);
    }
  }
  return [...groups.values()];
}

/** "dspace: light, dark; iplweb: contrast" */
function places(set) {
  const by = new Map();
  for (const w of set) {
    const [profile, variant] = w.split('/');
    by.set(profile, [...(by.get(profile) ?? []), variant]);
  }
  return [...by].map(([p, v]) => `${p}: ${v.join(', ')}`).join('; ');
}

export function summarize(meta, results) {
  const opened = results.filter((r) => !r.error);
  const failed = results.filter((r) => r.error);
  const lines = ['# Accessibility audit', '',
    `- Backend: ${meta.rest}`,
    `- Run: ${meta.started} – ${meta.finished}`,
    `- Profiles: ${meta.profiles.join(', ')}; variants: ${meta.variants.join(', ')}; first language: ${meta.language}; logged in: ${meta.loggedIn ? 'yes' : 'no'}`,
    `- Tools: ${meta.tools.join(', ')} (axe-core inside axe-playwright-python), Chromium`,
    `- ${new Set(results.filter((r) => r.kind !== 'journey').map((r) => `${r.profile} ${r.auth} ${r.url}`)).size} pages, ${opened.length} page × variant checks and journeys, ${failed.length} could not be opened`,
    '', 'Method and how to read this: docs/accessibility-audit.md. A rule here is a lead, not a verdict: confirm each in the page before it goes to findings.md.', ''];

  const axe = group(opened, (r) => r.axe, (v) => v.id)
    .map((g) => ({ ...g, ...wcagOf(g.item.tags) }))
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level)
      || IMPACT.indexOf(a.item.impact) - IMPACT.indexOf(b.item.impact) || b.count - a.count);
  const own = group(opened, (r) => r.checks, (c) => c.rule)
    .map((g) => ({ ...g, criteria: [g.item.sc], level: OWN_LEVEL[g.item.sc] ?? 'A' }))
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || b.count - a.count);

  const wcagCount = axe.filter((g) => g.level !== 'best practice').length + own.length;
  lines.push('## Overview', '',
    `${wcagCount} WCAG rules broken somewhere (axe: ${axe.filter((g) => g.level !== 'best practice').length}, own checks: ${own.length}), `
    + `${axe.filter((g) => g.level === 'best practice').length} best-practice rules.`, '');
  for (const g of [...axe, ...own].filter((x) => x.level !== 'best practice')) {
    lines.push(`- **${g.criteria.join(', ') || '–'} (${g.level})** ${g.item.id ?? g.item.rule}: ${g.count}× on ${g.kinds.size} kinds of page — ${places(g.where)}`);
  }
  lines.push('');

  const section = (title, list, describe) => {
    if (!list.length) {
      return;
    }
    lines.push(`## ${title}`, '');
    for (const g of list) {
      describe(g);
      lines.push(`- Where: ${places(g.where)}`, `- Kinds of page (${g.kinds.size}): ${[...g.kinds].slice(0, 12).map(code).join(', ')}${g.kinds.size > 12 ? ', …' : ''}`, '- Elements:');
      for (const e of g.examples.values()) {
        lines.push(`  - ${code(e.target || '(page)')} on ${code(e.url)} (${e.where})`);
        if (e.html) {
          lines.push(`    - ${code(e.html)}`);
        }
        if (e.summary) {
          lines.push(`    - ${e.summary.replace(/\s+/g, ' ').slice(0, 300)}`);
        }
        if (e.message) {
          lines.push(`    - ${e.message}${e.element?.name ? ` — ${code(e.element.name)}` : ''}`);
        }
      }
      lines.push('');
    }
  };
  section('axe-core: WCAG violations', axe.filter((g) => g.level !== 'best practice'), (g) => {
    lines.push(`### ${g.item.id} — ${g.criteria.join(', ') || 'no criterion'} (${g.level}, ${g.item.impact})`, '',
      `${g.item.help} (${g.item.helpUrl}). ${g.count} elements.`, '');
  });
  section('Own checks (keyboard, reflow, text spacing, headings)', own, (g) => {
    lines.push(`### ${g.item.rule} — ${g.item.sc} (${g.level})`, '', `${g.item.message.replace(/ by \d+ px/, '')}. ${g.count}×.`, '');
  });
  section('axe-core: best practice (not WCAG; fix when cheap)', axe.filter((g) => g.level === 'best practice'), (g) => {
    lines.push(`### ${g.item.id} (${g.item.impact})`, '', `${g.item.help} (${g.item.helpUrl}). ${g.count} elements.`, '');
  });

  const review = group(opened, (r) => r.incomplete, (v) => v.id).sort((a, b) => b.count - a.count);
  if (review.length) {
    lines.push('## Needs a person (axe: "incomplete")', '',
      'axe could not decide these (e.g. contrast over a background image or a gradient): look at the elements.', '');
    for (const g of review) {
      const { criteria } = wcagOf(g.item.tags);
      lines.push(`- **${g.item.id}** (${criteria.join(', ') || 'best practice'}): ${g.count}× — ${places(g.where)}; e.g. ${code([...g.examples.values()][0]?.target)} on ${code([...g.examples.values()][0]?.url)}`);
    }
    lines.push('');
  }

  if (failed.length) {
    lines.push('## Could not be opened', '', ...failed.slice(0, 30).map((r) => `- ${code(r.url)} (${where(r)}): ${r.error}`), '');
  }

  const journeys = results.filter((r) => r.kind === 'journey');
  if (journeys.length) {
    lines.push('## Journeys', '', 'Tasks done with the keyboard, heard through the virtual screen reader; the transcript has every key pressed and what the reader said after it.', '');
    for (const r of journeys) {
      const notes = [...r.checks.map((c) => c.rule), ...(r.error ? [`stopped: ${r.error}`] : [])];
      lines.push(`- ${r.profile}, ${r.auth}: ${code(r.url.replace('journey:', ''))} — \`${r.reader}\`${notes.length ? ` — ${notes.join(', ')}` : ''}`);
    }
    lines.push('');
  }

  lines.push('## Pages audited', '');
  const byProfile = new Map();
  for (const r of results.filter((x) => x.variant === meta.variants[0] && x.kind !== 'journey')) {
    const key = `${r.profile}, ${r.auth}`;
    byProfile.set(key, [...(byProfile.get(key) ?? []), r]);
  }
  for (const [key, list] of byProfile) {
    lines.push(`<details><summary>${key}: ${list.length} pages</summary>`, '',
      ...list.map((r) => `- ${code(r.url)}${r.aria ? ` — tree: \`${r.aria}\`` : ''}${r.reader ? `, reader: \`${r.reader}\`` : ''}`), '', '</details>', '');
  }
  return lines.join('\n');
}
