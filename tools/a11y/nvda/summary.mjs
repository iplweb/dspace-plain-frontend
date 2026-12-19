// A summary of one run of tools/a11y/nvda/run.sh, for a person to read
// before the transcripts: summary.md next to them.
//
//   node tools/a11y/nvda/summary.mjs <run>/nvda [<earlier run>/nvda]
//
// For each transcript: the headings and the landmarks NVDA reached (a skipped
// heading level marked), and phrases worth a look (below). With an earlier run
// (run.sh passes the latest one before this): what NVDA says differently, as
// a diff of the transcripts without their time stamps.
//
// The phrases are NVDA's in Polish (the guest's language; the frontend runs
// in Polish too): "nagłówek, poziom 2", "punkt orientacyjny", …
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Phrases worth a look: a sign named aloud, a control without a name, … */
export const SUSPECT = [
  [/trójkąt|strzałka|ołówek|haczyk|koło zębate|punktor|gwiazdka|kreska pionowa|znak mnożenia/i, 'a sign read aloud'],
  [/^(link|przycisk|grafika|pole edycji)$/, 'a control or image without a name'],
  [/(^|, )(link|przycisk), (link|przycisk)(,|$)/, 'two controls in a row, the first without a name'],
  [/\b[a-z0-9-]+\.[a-z]+\.[a-z]+\b/, 'a message key instead of text'],
];

/** One transcript: its title, and its steps with the phrases NVDA said. */
export function parse(text) {
  const steps = [];
  let title = '';
  let current = { label: '(page loaded)', phrases: [] };
  for (const line of text.split('\n')) {
    if (line.startsWith('# ') && !title) {
      title = line.slice(2);
    } else if (line.startsWith('› ')) {
      steps.push(current);
      current = { label: line.slice(2), phrases: [] };
    } else if (line.startsWith('  ')) {
      current.phrases.push(line.slice(2));
    }
  }
  steps.push(current);
  return { title, steps: steps.filter((s) => s.phrases.length || s.label !== '(page loaded)') };
}

const HEADING = /(?:^|, )nagłówek, poziom (\d)(?:,|$)/;
// NVDA's words around a name: roles, states, a landmark entered, a language
const NOISE = [
  /(?:^|[,.] )(?:[^,.]+, )?[^,.]+ punkt orientacyjny(?=[,.]|$)/g, /(?:^|, )(?:koniec )?(?:lista|sekcja|podkreślony)(?:, z \d+ element\w*)?(?=,|$)/g,
  /(?:^|, )link(?=,|$)/g, /(?:^|, )[A-ZŁŚŻ][a-ząćęłńóśźż]+ \(nie jest wspierany\)(?=,|$)/g,
];
const clean = (phrase) => NOISE.reduce((t, re) => t.replace(re, ''), phrase.replace(HEADING, ''))
  .replace(/^[,.] |, $/g, '').replace(/\s+/g, ' ').trim();

/**
 * The headings NVDA reached with H (the steps that move by headings; all
 * steps when there are none), in order, without repeats.
 */
export function headings(steps) {
  const byH = steps.filter((s) => /(^|, )H ×/.test(s.label));
  const seen = new Set();
  const out = [];
  for (const phrase of (byH.length ? byH : steps).flatMap((s) => s.phrases)) {
    const m = phrase.match(HEADING);
    const name = m && clean(phrase);
    if (m && !seen.has(`${m[1]} ${name}`)) {
      seen.add(`${m[1]} ${name}`);
      out.push({ level: Number(m[1]), name });
    }
  }
  return out;
}

/** The landmarks NVDA announced ("główne", "Filtry, uzupełniający", …), without repeats. */
export function landmarks(steps) {
  const out = [];
  for (const phrase of steps.flatMap((s) => s.phrases)) {
    for (const m of phrase.matchAll(/(?:^|[,.] )((?:[^,.]+, )?[^,.]+) punkt orientacyjny/g)) {
      if (!out.includes(m[1])) {
        out.push(m[1]);
      }
    }
  }
  return out;
}

export function suspects(steps) {
  const out = [];
  for (const s of steps) {
    for (const phrase of s.phrases) {
      for (const [re, why] of SUSPECT) {
        if (re.test(phrase) && !out.some((o) => o.phrase === phrase)) {
          out.push({ step: s.label, phrase, why });
        }
      }
    }
  }
  return out;
}

const transcripts = (dir) => readdirSync(dir).filter((f) => f.endsWith('.txt') && f !== 'exit-code.txt').sort();
const stamped = (text) => text.split('\n').filter((l) => !/^# \d{4}-\d\d-\d\dT/.test(l)).join('\n');

/** The transcripts that changed since an earlier run, as one unified diff. */
function changes(dir, earlier) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'nvda-diff-'));
  try {
    // only the paths of this run: one run with NVDA_GREP removes nothing
    const these = transcripts(dir);
    for (const [name, from] of [['before', earlier], ['after', dir]]) {
      mkdirSync(path.join(tmp, name));
      for (const f of transcripts(from).filter((t) => these.includes(t))) {
        writeFileSync(path.join(tmp, name, f), stamped(readFileSync(path.join(from, f), 'utf8')));
      }
    }
    const r = spawnSync('diff', ['-u', '-r', '-N', 'before', 'after'], { cwd: tmp, encoding: 'utf8' });
    if (r.status > 1) {
      throw new Error(`diff: ${r.stderr}`);
    }
    return r.stdout;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function summarize(dir, earlier) {
  const lines = [`# What NVDA said: ${path.basename(path.dirname(path.resolve(dir)))}`, ''];
  const all = [];
  for (const f of transcripts(dir)) {
    const { title, steps } = parse(readFileSync(path.join(dir, f), 'utf8'));
    lines.push(`## ${f}`, '', title, '');
    const hs = headings(steps);
    if (hs.length) {
      lines.push('Headings:', '');
      let previous = 0;
      for (const h of hs) {
        const skip = previous && h.level > previous + 1 ? ` **(skips h${previous + 1})**` : '';
        lines.push(`${'  '.repeat(h.level - 1)}- h${h.level} ${h.name}${skip}`);
        previous = h.level;
      }
      lines.push('');
    }
    const ls = landmarks(steps);
    if (ls.length) {
      lines.push(`Landmarks: ${ls.join(' · ')}`, '');
    }
    const unspoken = steps.flatMap((s) => s.phrases).filter((p) => /\(nie jest wspierany\)/.test(p)).length;
    if (unspoken) {
      lines.push(`In another language NVDA has no voice for: ${unspoken} phrases (\`lang\` is set; the guest lacks that voice)`, '');
    }
    const ss = suspects(steps);
    for (const s of ss) {
      all.push({ file: f, ...s });
    }
    lines.push(ss.length ? `Worth a look: ${ss.length} (below)` : 'Worth a look: nothing', '');
  }
  lines.push('## Worth a look', '');
  if (!all.length) {
    lines.push('Nothing.', '');
  }
  for (const s of all) {
    lines.push(`- ${s.file}, ${s.step}: ${s.why}  `, `  \`${s.phrase}\``);
  }
  if (earlier) {
    const diff = changes(dir, earlier);
    lines.push('', `## Changes since ${path.basename(path.dirname(path.resolve(earlier)))}`, '');
    lines.push(diff ? `\`\`\`diff\n${diff}\`\`\`` : 'None: NVDA said the same.', '');
  }
  return `${lines.join('\n')}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, earlier] = process.argv.slice(2);
  if (!dir || !existsSync(dir)) {
    console.error('usage: node tools/a11y/nvda/summary.mjs <run>/nvda [<earlier run>/nvda]');
    process.exit(2);
  }
  const out = path.join(dir, 'summary.md');
  writeFileSync(out, summarize(dir, earlier));
  console.log(out);
}
