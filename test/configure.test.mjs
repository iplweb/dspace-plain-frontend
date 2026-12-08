// Layout of plugins and themes (src/core/catalog.mjs), the settings file and
// the pure parts of `make configure` (tools/configure/files.mjs).

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ROOT, envFilePath, listModules, loadEnvFile, parseEnv, resolveModule, siteDir, splitList } from '../src/core/catalog.mjs';
import { ProbeError, dspaceNotes, envFileText, nginxSite, probeRest, proxiesRest, quote, systemdUnit } from '../tools/configure/files.mjs';
import { modeOf, nameFieldsCheck, usesGrobid, usesNameSuggest } from '../tools/configure/steps.mjs';
import { parseKeys } from '../tools/configure/terminal.mjs';

function tree(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'plain-catalog-'));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('plugins and themes by name: local before contrib before core, else a package', () => {
  const root = tree({
    'plugins/home/index.mjs': '// Core home.\n',
    'contrib/plugins/extra/index.mjs': '// Contrib extra.\n',
    'local/plugins/home/index.mjs': '// My home page.\n',
    'themes/dspace/index.mjs': '',
    'themes/plain/index.mjs': '',
    'contrib/themes/iplweb/index.mjs': '',
  });
  try {
    const at = (file) => pathToFileURL(path.join(root, file)).href;
    assert.equal(resolveModule('home', 'plugin', root), at('local/plugins/home/index.mjs'));
    assert.equal(resolveModule('extra', 'plugin', root), at('contrib/plugins/extra/index.mjs'));
    assert.equal(resolveModule('iplweb', 'theme', root), at('contrib/themes/iplweb/index.mjs'));
    assert.equal(resolveModule('dspace', 'theme', root), at('themes/dspace/index.mjs'));
    // "default" was the name of "plain" until 2026-12
    assert.equal(resolveModule('default', 'theme', root), at('themes/plain/index.mjs'));
    assert.equal(resolveModule('some-package', 'plugin', root), 'some-package');
    assert.equal(resolveModule('@scope/pkg', 'plugin', root), '@scope/pkg');
    assert.equal(resolveModule('./plugins/home/index.mjs', 'plugin', root), at('plugins/home/index.mjs'));
    const mod = { name: 'inline', setup() {} };
    assert.equal(resolveModule(mod), mod);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('old paths of moved plugins and themes still work', () => {
  const href = resolveModule('./plugins/iplweb-share/index.mjs', 'plugin');
  assert.equal(fileURLToPath(href), path.join(ROOT, 'contrib/plugins/iplweb-share/index.mjs'));
  assert.equal(fileURLToPath(resolveModule('./themes/iplweb/index.mjs', 'theme')), path.join(ROOT, 'contrib/themes/iplweb/index.mjs'));
});

test('every plugin and theme of the default configuration resolves to a file', async () => {
  const { default: config } = await import('../plain.config.mjs');
  for (const ref of config.plugins) {
    assert.ok(resolveModule(ref, 'plugin').startsWith('file:'), ref);
  }
  assert.equal(config.theme, 'dspace');
  assert.equal(fileURLToPath(resolveModule(config.theme, 'theme')), path.join(ROOT, 'themes/dspace/index.mjs'));
  assert.equal(fileURLToPath(resolveModule('default', 'theme')), path.join(ROOT, 'themes/plain/index.mjs'));
});

test('a theme of its own named "default" in local/ still wins over the old name', () => {
  const root = tree({ 'themes/plain/index.mjs': '', 'local/themes/default/index.mjs': '' });
  try {
    assert.equal(resolveModule('default', 'theme', root), pathToFileURL(path.join(root, 'local/themes/default/index.mjs')).href);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('listModules: one entry per name, where it comes from, first comment line', () => {
  const root = tree({
    'plugins/home/index.mjs': '// Home page: the welcome text.\n// more\n',
    'local/plugins/home/index.mjs': '// My home page\n// still the first sentence.\n// other\n',
    'contrib/plugins/extra/index.mjs': 'export default {};\n',
    'contrib/plugins/extra/package.json': '{}',
  });
  try {
    assert.deepEqual(listModules('plugin', root), [
      { name: 'extra', where: 'contrib', dir: 'contrib/plugins/extra', description: '', hasDependencies: true },
      { name: 'home', where: 'local', dir: 'local/plugins/home', description: 'My home page still the first sentence', hasDependencies: false },
    ]);
    const real = listModules('plugin').map((p) => p.name);
    assert.ok(real.includes('iplweb-citation') && real.includes('search'));
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('parseEnv: comments, export, quotes; bad lines are errors', () => {
  assert.deepEqual(parseEnv('# c\n\nexport A=1\nB = two words\nC="x \\"y\\" $z"\nD=\'a#b\'\nE=\nF="C:\\\\new"\n'), {
    A: '1', B: 'two words', C: 'x "y" $z', D: 'a#b', E: '', F: 'C:\\new',
  });
  assert.throws(() => parseEnv('nonsense'), /not KEY=value/);
});

test('loadEnvFile: the environment wins; ENV_FILE; missing default file is fine', () => {
  const root = tree({ 'local/plain.env': 'REST=http://a/server\nPORT=1\n', 'other.env': 'PORT=2\n' });
  try {
    const env = { PORT: '9' };
    assert.equal(loadEnvFile(env, root), path.join(root, 'local/plain.env'));
    assert.deepEqual(env, { PORT: '9', REST: 'http://a/server' });
    const env2 = { ENV_FILE: 'other.env' };
    loadEnvFile(env2, root);
    assert.equal(env2.PORT, '2');
    assert.equal(loadEnvFile({ ENV_FILE: '' }, root), null);
    assert.throws(() => loadEnvFile({ ENV_FILE: 'missing.env' }, root), /does not exist/);
    rmSync(path.join(root, 'local/plain.env'));
    assert.equal(loadEnvFile({}, root), null);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('siteDir: config, SITE_DIR, IPLWEB_SITE_DIR, from the project root', () => {
  assert.equal(siteDir({}, {}, '/r'), '/r/site');
  assert.equal(siteDir({}, { IPLWEB_SITE_DIR: 'x' }, '/r'), '/r/x');
  assert.equal(siteDir({}, { SITE_DIR: 'local/site', IPLWEB_SITE_DIR: 'x' }, '/r'), '/r/local/site');
  assert.equal(siteDir({ siteDir: '/abs' }, { SITE_DIR: 'y' }, '/r'), '/abs');
});

test('the settings file: groups, quoting, unknown keys kept; it parses back', () => {
  const values = { REST: 'http://localhost:8080/server', SITE_NAME: 'Repo "UM" $1', PORT: '4400', THEME: 'iplweb', ACCESS_LOG: undefined };
  const text = envFileText(values, { PAGE_SIZE: '20', REST: 'old' }, new Date('2026-12-08T10:00:00Z'));
  assert.match(text, /written by `make configure` on 2026-12-08/);
  assert.match(text, /# DSpace\nREST=http:\/\/localhost:8080\/server\n/);
  assert.match(text, /# Other settings \(kept from the previous file\)\nPAGE_SIZE=20\n$/);
  assert.doesNotMatch(text, /ACCESS_LOG/);
  assert.deepEqual(parseEnv(text), { REST: values.REST, SITE_NAME: values.SITE_NAME, THEME: 'iplweb', PORT: '4400', PAGE_SIZE: '20' });
  assert.equal(quote('Example Repository'), 'Example Repository'); // docker run --env-file keeps quotes
  assert.equal(quote('http://x/y,z'), 'http://x/y,z');
  assert.equal(quote('a#b $c'), "'a#b $c'");
  assert.equal(quote("it's \\ $x"), '"it\'s \\\\ \\$x"');
  assert.throws(() => quote('a\nb'), /span lines/);
  for (const value of ['C:\\new', "it's \\ $x \"q\"", ' padded ', 'a#b']) {
    assert.equal(parseEnv(`K=${quote(value)}`).K, value, value);
  }
});

test('GROBID: asked only with iplweb-grobid, written in its own group', () => {
  assert.equal(usesGrobid({ PLUGINS: 'iplweb-share,iplweb-grobid' }), true);
  assert.equal(usesGrobid({ PLUGINS: 'iplweb-share' }), false);
  assert.equal(usesGrobid({}), false);
  const text = envFileText({ PLUGINS: 'iplweb-grobid', GROBID_URL: 'http://grobid:8070' }, { GROBID_TIMEOUT_MS: '30000' });
  assert.match(text, /# Metadata from PDFs \(iplweb-grobid, docs\/grobid\.md\)\nGROBID_URL=http:\/\/grobid:8070\n/);
  assert.match(text, /GROBID_TIMEOUT_MS=30000\n$/);
});

test('name suggestions: asked only with iplweb-name-suggest, fields checked, written in their own group', () => {
  assert.equal(usesNameSuggest({ PLUGINS: 'iplweb-grobid,iplweb-name-suggest' }), true);
  assert.equal(usesNameSuggest({ PLUGINS: 'iplweb-grobid' }), false);
  assert.equal(nameFieldsCheck('dc.contributor.author, dc.creator'), null);
  assert.equal(nameFieldsCheck(''), null);
  assert.match(nameFieldsCheck('dc.creator,author'), /author$/);
  const text = envFileText({ PLUGINS: 'iplweb-name-suggest', NAME_SUGGEST_FIELDS: 'dc.contributor.author,dc.creator' }, { NAME_SUGGEST_LIMIT: '5' });
  assert.match(text, /# Name suggestions \(iplweb-name-suggest, docs\/name-suggest\.md\)\nNAME_SUGGEST_FIELDS=dc\.contributor\.author,dc\.creator\n/);
  assert.match(text, /NAME_SUGGEST_LIMIT=5\n$/);
});

test('nginx site: REST proxied only when PUBLIC_REST shares the domain and REST is another server', () => {
  const base = { root: '/srv/plain', publicUrl: 'https://repo.example.org', port: '4400', rest: 'http://localhost:8080/server', uploadBytes: 512 * 1024 * 1024 };
  const same = nginxSite({ ...base, publicRest: 'https://repo.example.org/server' });
  assert.match(same, /server_name repo\.example\.org;/);
  assert.match(same, /location = \/server \{\n\s+return 301 \/server\/;/);
  assert.match(same, /location \/server\/ \{\n\s+proxy_pass http:\/\/localhost:8080\/server\/;\n\s+proxy_http_version 1\.1;/);
  assert.match(same, /location \/ \{\n\s+proxy_pass http:\/\/127\.0\.0\.1:4400;\n\s+proxy_http_version 1\.1;/);
  assert.match(same, /client_max_body_size 513m;/);
  assert.match(same, /certbot --nginx -d repo\.example\.org/);
  assert.match(same, /sudo cp \/srv\/plain\/local\/deploy\/nginx\.conf /);
  assert.doesNotMatch(nginxSite({ ...base, publicRest: 'https://api.example.org/server' }), /location \/server\//);
  // REST on the site's own domain: proxying /server would loop
  const own = { ...base, rest: 'https://repo.example.org/server', publicRest: 'https://repo.example.org/server' };
  assert.equal(proxiesRest(own), false);
  assert.doesNotMatch(nginxSite(own), /location \/server\//);
});

test('systemd unit runs serve.mjs from the checkout; another settings file in ENV_FILE', () => {
  const opts = { root: '/srv/plain', node: '/usr/bin/node', user: 'dspace', envFile: '/srv/plain/local/plain.env', defaultEnvFile: '/srv/plain/local/plain.env' };
  const unit = systemdUnit(opts);
  assert.match(unit, /WorkingDirectory=\/srv\/plain\n/);
  assert.match(unit, /ExecStart=\/usr\/bin\/node plugins\/ops\/serve\.mjs\n/);
  assert.match(unit, /User=dspace\n/);
  assert.doesNotMatch(unit, /ENV_FILE/);
  const other = systemdUnit({ ...opts, envFile: '/etc/plain/my settings.env', node: '/opt/my node/bin/node' });
  assert.match(other, /\nEnvironment="ENV_FILE=\/etc\/plain\/my settings\.env"\n/);
  assert.match(other, /ExecStart="\/opt\/my node\/bin\/node" plugins/);
});

test('modeOf: the ways to run from HOST and TRUST_PROXY; others are kept as they are', () => {
  assert.equal(modeOf({}), 'proxy');
  assert.equal(modeOf({ HOST: '0.0.0.0', TRUST_PROXY: 'private' }), 'docker');
  assert.equal(modeOf({ HOST: '0.0.0.0', TRUST_PROXY: 'none' }), 'direct');
  assert.equal(modeOf({ HOST: '::1', TRUST_PROXY: '10.0.0.0/8' }), 'HOST=::1, TRUST_PROXY=10.0.0.0/8');
});

test('parseKeys: sequences, text, a sequence cut at the end of a chunk', () => {
  assert.deepEqual(parseKeys('\x1b[A\x1b[Bó\r \x03'), { keys: ['up', 'down', { text: 'ó' }, 'enter', 'space', 'quit'], rest: '' });
  assert.deepEqual(parseKeys('a\x1b['), { keys: [{ text: 'a' }], rest: '\x1b[' });
  assert.deepEqual(parseKeys('\x1b'), { keys: [], rest: '\x1b' });
  assert.deepEqual(parseKeys('\x1bx'), { keys: ['esc', { text: 'x' }], rest: '' });
});

test('splitList and envFilePath', () => {
  assert.deepEqual(splitList(' a, b,,c '), ['a', 'b', 'c']);
  assert.deepEqual(splitList(undefined), []);
  assert.equal(envFilePath({}, '/r'), '/r/local/plain.env');
  assert.equal(envFilePath({ ENV_FILE: '/etc/x.env' }, '/r'), '/etc/x.env');
  assert.equal(envFilePath({ ENV_FILE: '' }, '/r'), null);
});

test('probeRest reads GET /api; dspaceNotes compares it with the answers', async () => {
  const body = { dspaceName: 'Repo', dspaceVersion: 'DSpace 10.1', dspaceServer: 'https://r.org/server', dspaceUI: 'https://r.org' };
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return { ok: true, json: async () => body };
  };
  const b = await probeRest('http://localhost:8080/server/', { fetchImpl });
  assert.deepEqual(seen, ['http://localhost:8080/server/api']);
  assert.deepEqual(b, { name: 'Repo', version: 'DSpace 10.1', server: 'https://r.org/server', ui: 'https://r.org' });
  await assert.rejects(probeRest('http://x', { fetchImpl: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  await assert.rejects(probeRest('http://x', { fetchImpl: async () => { throw refused; } }),
    (err) => err instanceof ProbeError && err.message === 'http://x/api: ECONNREFUSED');
  await assert.rejects(probeRest('http://x', { fetchImpl: async () => ({ ok: true, json: async () => JSON.parse('<html>') }) }), /did not answer JSON/);
  await assert.rejects(probeRest('http://x', { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /does not look like/);
  assert.deepEqual(dspaceNotes({ PUBLIC_REST: 'https://r.org/server/', PUBLIC_URL: 'https://r.org' }, b), []);
  const notes = dspaceNotes({ PUBLIC_REST: 'https://r.org/server', PUBLIC_URL: 'https://new.r.org' }, b);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /dspace\.ui\.url/);
  assert.deepEqual(dspaceNotes({ PUBLIC_URL: 'x' }, null), []);
});
