// The questions of `make configure`, in order. A step is { title, skip?(),
// run(term, frame) }; run returns NEXT, DONE (the last step), BACK or QUIT.
// Most steps ask one widget and store the answer: made with question().

import os from 'node:os';

import { DEFAULTS, DEFAULT_PLUGINS } from '../../plain.config.mjs';
import { DEFAULTS as OPS_DEFAULTS } from '../../plugins/ops/settings.mjs';
import { DEFAULT_FIELDS as NAME_SUGGEST_FIELDS } from '../../contrib/plugins/iplweb-name-suggest/settings.mjs';
import { splitList } from '../../src/core/catalog.mjs';
import { DEPLOY, ProbeError, dspaceNotes, envFileText, isUrl, probeRest, proxiesRest, trimSlash } from './files.mjs';
import { BACK, QUIT, accent, ask, busy, checklist, choose, dim, good, show, warn, wrap } from './terminal.mjs';

export const NEXT = Symbol('next');
export const DONE = Symbol('done');

const NAME_SUGGEST_DEFAULT = NAME_SUGGEST_FIELDS.join(', ');
const urlCheck = (text) => (isUrl(text) ? null : 'Not an http(s) URL.');
const ended = (r) => r === BACK || r === QUIT;

// Plugins a theme loads itself: offering them too would set them up twice.
const LOADED_BY_THEME = new Set(['iplweb-appearance-designer']);

/** The ways to run plain: what HOST and TRUST_PROXY are for each. */
const MODES = {
  proxy: { HOST: '127.0.0.1', TRUST_PROXY: 'loopback', label: 'Behind nginx or Caddy on this machine (recommended)',
    hint: 'Listens on 127.0.0.1; trusts X-Forwarded-* from the local proxy. A ready nginx site can be written at the end.' },
  docker: { HOST: '0.0.0.0', TRUST_PROXY: 'private', label: 'In a container, behind a proxy container',
    hint: 'Listens on 0.0.0.0; trusts X-Forwarded-* from private networks.' },
  direct: { HOST: '0.0.0.0', TRUST_PROXY: 'none', label: 'Directly, no proxy (testing)', hint: 'Listens on 0.0.0.0; no HTTPS.' },
};

/** The mode the current HOST and TRUST_PROXY make, or a description of them when they are none of these. */
export function modeOf(values) {
  const host = values.HOST ?? DEFAULTS.HOST;
  const trust = values.TRUST_PROXY ?? OPS_DEFAULTS.TRUST_PROXY;
  const mode = Object.keys(MODES).find((m) => MODES[m].HOST === host && MODES[m].TRUST_PROXY === trust);
  return mode ?? `HOST=${host}, TRUST_PROXY=${trust}`;
}

/** Whether iplweb-grobid is chosen (it asks for GROBID_URL). */
export const usesGrobid = (values) => splitList(values.PLUGINS).includes('iplweb-grobid');

/** Whether iplweb-name-suggest is chosen (it asks for NAME_SUGGEST_FIELDS). */
export const usesNameSuggest = (values) => splitList(values.PLUGINS).includes('iplweb-name-suggest');

/** NAME_SUGGEST_FIELDS as typed: metadata fields, comma separated (empty: the default fields). */
export function nameFieldsCheck(text) {
  const bad = splitList(text).filter((f) => !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/.test(f));
  return bad.length ? `Not a metadata field (schema.element[.qualifier]): ${bad.join(', ')}` : null;
}

/** Whether the configuration reads SITE_DIR (the iplweb theme, the iplweb-site plugin). */
export const usesSiteDir = (values) => values.THEME === 'iplweb' || splitList(values.PLUGINS).includes('iplweb-site');

/**
 * A step that shows one widget, then save(answer). widget(term, frame) gets
 * the frame with help added; save may return BACK to show the step again.
 */
function question(title, help, widget, save, extra = {}) {
  return {
    title,
    ...extra,
    async run(term, frame) {
      for (;;) {
        const answer = await widget(term, { ...frame, help: typeof help === 'function' ? help() : help });
        if (ended(answer)) {
          return answer;
        }
        if ((await save(answer, term, frame)) !== BACK) {
          return NEXT;
        }
      }
    },
  };
}

export function steps(ctx) {
  const v = ctx.values;
  const url = (key, fallback) => ({ value: v[key] ?? fallback(), required: true, validate: urlCheck });
  const store = (key, map = (x) => x) => (answer) => { v[key] = map(answer); };
  const backend = () => ctx.backend;

  return [
    question('Welcome',
      ctx.existing
        ? `Settings are read from ${ctx.rel(ctx.file)}, which exists: its values are the defaults below, and keys this wizard does not ask about are kept.`
        : `This writes ${ctx.rel(ctx.file)}: the settings this checkout starts with (the program reads it; the environment wins). Nothing is written until the last step.`,
      (term, frame) => choose(term, frame, [
        { value: 'go', label: 'Start', hint: 'About fifteen questions; Esc goes one step back.' },
        { value: 'quit', label: 'Quit' },
      ], 'go').then((r) => (r === 'quit' ? QUIT : r)),
      () => {}),

    question('DSpace REST API (what this server calls)',
      'The address of the DSpace backend as this machine reaches it, ending in /server. On the same machine usually http://localhost:8080/server.',
      (term, frame) => ask(term, frame, url('REST', () => DEFAULTS.REST)),
      async (answer, term, frame) => {
        v.REST = trimSlash(answer);
        busy(term, frame, [`  Asking ${v.REST}/api …`]);
        try {
          ctx.backend = await probeRest(v.REST);
          return NEXT;
        } catch (err) {
          if (!(err instanceof ProbeError)) {
            throw err;
          }
          ctx.backend = null;
          const r = await choose(term, {
            ...frame,
            title: 'The REST API did not answer',
            help: `${err.message}. Keep the address (e.g. DSpace is not running yet) or type another one.`,
          }, [{ value: 'retry', label: 'Type another address' }, { value: 'keep', label: 'Keep it anyway' }], 'retry');
          return r === 'keep' ? NEXT : BACK;
        }
      }),

    question('Public REST API (dspace.server.url)',
      () => (backend() ? `${good('✓')} ${backend().name ?? 'DSpace'} ${backend().version ?? ''} answers; it knows itself as ${backend().server}. ` : '')
        + 'The address browsers use for the REST API and that DSpace knows itself by. Usually https://<your domain>/server.',
      (term, frame) => ask(term, frame, url('PUBLIC_REST', () => backend()?.server ?? v.REST)),
      store('PUBLIC_REST', trimSlash)),

    question('Public address of this site',
      () => `The URL visitors open, e.g. https://repository.example.org. DSpace's dspace.ui.url must be this address: e-mails (password reset, registration) link there.${backend()?.ui ? ` DSpace has dspace.ui.url = ${backend().ui}.` : ''}`,
      (term, frame) => ask(term, frame, url('PUBLIC_URL', () => backend()?.ui ?? v.PUBLIC_REST.replace(/\/server$/, ''))),
      (answer) => {
        v.PUBLIC_URL = trimSlash(answer);
        v.SECURE_COOKIES = v.PUBLIC_URL.startsWith('https:') ? '1' : undefined;
      }),

    question('Site name', 'Shown in the header (unless a logo replaces it) and in page titles.',
      (term, frame) => ask(term, frame, { value: v.SITE_NAME ?? backend()?.name ?? DEFAULTS.SITE_NAME, required: true }),
      store('SITE_NAME')),

    question('Languages', 'The first is the default; visitors switch in the header.',
      (term, frame) => choose(term, frame, [
        { value: 'pl,en', label: 'Polish, English' },
        { value: 'en,pl', label: 'English, Polish' },
        { value: 'pl', label: 'Polish only' },
        { value: 'en', label: 'English only' },
      ], v.LANGUAGES ?? DEFAULTS.LANGUAGES),
      store('LANGUAGES')),

    question('Theme', 'The look. Your own themes go into local/themes/<name>/ (docs/writing-plugins.md, "Themes").',
      (term, frame) => choose(term, frame,
        ctx.modules('theme').map((t) => ({ value: t.name, label: t.name, tag: t.where, hint: t.description })),
        v.THEME ?? DEFAULTS.THEME),
      store('THEME')),

    question('Light and dark mode', 'What visitors get. (The iplweb theme can override this with its published settings.)',
      (term, frame) => choose(term, frame, [
        { value: 'auto', label: 'Follow the system, with a switch in the header' },
        { value: 'light', label: 'Light only' },
        { value: 'dark', label: 'Dark only' },
      ], v.COLOR_SCHEME ?? DEFAULTS.COLOR_SCHEME),
      store('COLOR_SCHEME')),

    question('Instant navigation',
      'How fast moving between pages feels (docs/instant-navigation.md). Everything works without JavaScript in every mode.',
      (term, frame) => choose(term, frame, [
        { value: 'off', label: 'Off', hint: 'Plain links and forms. Recommended.' },
        { value: 'prefetch', label: 'Load the next page ahead', hint: 'While the pointer rests on a link (Speculation Rules); browsers or add-ons may refuse it.' },
        { value: 'swap', label: 'Load ahead and swap pages without a full reload', hint: 'As a single-page app: only the page content changes, search results update in place.' },
      ], v.INSTANT_NAV ?? DEFAULTS.INSTANT_NAV),
      store('INSTANT_NAV')),

    question('Optional plugins',
      'Core features are always on. These come with plain (contrib) or with this installation (local/plugins).',
      (term, frame) => {
        const isExample = (p) => p.name.startsWith('example-');
        const offered = ctx.modules('plugin')
          .filter((p) => !DEFAULT_PLUGINS.includes(p.name) && !LOADED_BY_THEME.has(p.name) && p.where !== 'core')
          .sort((a, b) => isExample(a) - isExample(b)); // examples last; the sort is stable
        const options = offered.map((p) => ({ value: p.name, label: p.name, tag: isExample(p) ? 'example' : p.where, hint: p.description }));
        const current = splitList(v.PLUGINS);
        for (const ref of current.filter((c) => !options.some((o) => o.value === c))) {
          options.push({ value: ref, label: ref, tag: 'current', hint: 'From the current file (a path, a package or a core plugin).' });
        }
        return checklist(term, frame, options, current);
      },
      (answer) => { v.PLUGINS = answer.join(',') || undefined; }),

    question('Site directory (logo, favicon, texts)',
      'The iplweb theme and the iplweb-site plugin read branding/logo.svg, branding/favicon.*, i18n/<lang>.json and texts/ from here (the layout of dspace-iplweb\'s site/). Relative to the project root; created if missing.',
      (term, frame) => ask(term, frame, { value: v.SITE_DIR ?? ctx.previous.IPLWEB_SITE_DIR ?? 'local/site', required: true }),
      store('SITE_DIR'),
      { skip: () => !usesSiteDir(v) }),

    question('GROBID (metadata from PDFs)',
      'iplweb-grobid sends uploaded PDFs to your own GROBID service (docs/grobid.md: a container with about 4 GB RAM). Its base URL, e.g. http://localhost:8070 or http://grobid:8070 in Docker. Empty: the plugin stays off.',
      (term, frame) => ask(term, frame, { value: v.GROBID_URL ?? '', placeholder: '(off)', validate: urlCheck }),
      (answer) => { v.GROBID_URL = answer ? trimSlash(answer) : undefined; },
      { skip: () => !usesGrobid(v) }),

    question('Name suggestions (fields)',
      `iplweb-name-suggest suggests names already in the repository while an author, editor… is typed in the submission form and the metadata editor (docs/name-suggest.md). The metadata fields, comma separated. Empty: ${NAME_SUGGEST_DEFAULT}.`,
      (term, frame) => ask(term, frame, { value: v.NAME_SUGGEST_FIELDS ?? '', placeholder: '(default)', validate: nameFieldsCheck }),
      (answer) => { v.NAME_SUGGEST_FIELDS = splitList(answer).join(',') || undefined; },
      { skip: () => !usesNameSuggest(v) }),

    question('dspace-angular (optional)',
      'If you also run the Angular UI, its URL: other login methods and pages of plugins that are not loaded link there (marked ↗). Empty: no such links.',
      (term, frame) => ask(term, frame, { value: v.ANGULAR_URL ?? '', placeholder: '(none)', validate: urlCheck }),
      (answer) => { v.ANGULAR_URL = answer || undefined; }),

    question('How it runs', 'Where requests come from.',
      (term, frame) => choose(term, frame,
        Object.entries(MODES).map(([value, m]) => ({ value, label: m.label, hint: m.hint })), modeOf(v)),
      (answer) => {
        if (MODES[answer] && answer !== modeOf(v)) {
          v.HOST = MODES[answer].HOST;
          v.TRUST_PROXY = MODES[answer].TRUST_PROXY;
        }
      }),

    question('Port', 'TCP port to listen on.',
      (term, frame) => ask(term, frame, {
        value: v.PORT ?? DEFAULTS.PORT, required: true,
        validate: (t) => (/^\d+$/.test(t) && Number(t) > 0 && Number(t) < 65536 ? null : 'A number 1–65535.'),
      }),
      store('PORT')),

    question('Worker processes',
      () => `Each worker has its own page cache (memory grows with the number). This machine has ${os.availableParallelism()} CPU threads.`,
      (term, frame) => {
        const cpus = os.availableParallelism();
        const busySite = String(Math.max(2, Math.min(4, Math.floor(cpus / 2))));
        return choose(term, frame, [
          { value: '1', label: '1 (small site, or try it out)' },
          { value: busySite, label: `${busySite} (a busy site; recommended in production)` },
          { value: 'auto', label: `auto (one per CPU thread: ${cpus})` },
        ], v.WORKERS ?? OPS_DEFAULTS.WORKERS);
      },
      store('WORKERS')),

    question('Access log', 'One JSON line per request on stdout (journald / docker logs).',
      (term, frame) => choose(term, frame, [
        { value: 'json', label: 'On (JSON lines)' },
        { value: 'off', label: 'Off (the proxy logs requests)' },
      ], v.ACCESS_LOG ?? OPS_DEFAULTS.ACCESS_LOG),
      (answer) => { v.ACCESS_LOG = answer === OPS_DEFAULTS.ACCESS_LOG ? undefined : answer; }),

    question('Error reporting (optional)',
      'A Sentry or GlitchTip DSN: server errors (and browser errors) are reported there. Empty: off.',
      (term, frame) => ask(term, frame, { value: v.SENTRY_DSN ?? '', placeholder: '(off)', validate: urlCheck }),
      (answer) => {
        v.SENTRY_DSN = answer || undefined;
        v.SENTRY_ENVIRONMENT = answer ? (v.SENTRY_ENVIRONMENT ?? 'production') : undefined;
      }),

    {
      title: 'Summary',
      async run(term, frame) {
        const body = envFileText(v, ctx.previous).trimEnd().split('\n')
          .map((l) => (l.startsWith('#') ? dim(`  ${l}`) : `  ${l.replace(/^([A-Z_]+)=/, (m, k) => `${accent(k)}=`)}`));
        const notes = dspaceNotes(v, ctx.backend);
        if (notes.length) {
          body.push('', ...notes.flatMap((n) => wrap(`${warn('!')} ${n}`, 2)));
        }
        const restPath = proxiesRest({ publicUrl: v.PUBLIC_URL, rest: v.REST, publicRest: v.PUBLIC_REST })
          ? `; ${new URL(v.PUBLIC_REST).pathname} to the REST API` : '';
        const files = [
          { value: 'systemd', label: 'systemd unit', tag: DEPLOY.systemd.file, hint: `Runs this checkout as user ${os.userInfo().username} with ${process.execPath}.` },
          { value: 'nginx', label: 'nginx site', tag: DEPLOY.nginx.file, hint: `server_name ${new URL(v.PUBLIC_URL).hostname}; / to port ${v.PORT}${restPath}.` },
        ];
        for (;;) {
          const r = await show(term, {
            ...frame,
            help: `To be written to ${ctx.rel(ctx.file)}${ctx.existing ? ' (the old one is kept as .bak)' : ''}.`,
          }, body);
          if (ended(r)) {
            return r;
          }
          const deploy = await checklist(term, { ...frame, title: 'Write', help: `${ctx.rel(ctx.file)} is always written. Also:` },
            files, modeOf(v) === 'proxy' ? ['systemd', 'nginx'] : []);
          if (deploy === QUIT) {
            return QUIT;
          }
          if (deploy !== BACK) {
            ctx.deploy = deploy;
            return DONE;
          }
        }
      },
    },
  ];
}
