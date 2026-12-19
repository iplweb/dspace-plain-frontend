// What NVDA says on a few paths through dspace-plain-frontend: the home page,
// search and its results, an item page, the header's search suggestions, a
// filter on the results, browsing by author, a page that does not exist,
// logging in. Runs in the Windows guest
// (tools/a11y/nvda/run.sh copies it there) with Guidepup's NVDA and Chromium;
// writes one transcript per profile and path to NVDA_OUT/<profile>-<path>.txt.
//
// The transcripts are the result: nothing here asserts what NVDA should say.
// Each step lists the keys pressed ("› …") and then every phrase NVDA spoke
// in reply, usage hints included.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { nvdaTest as test } from '@guidepup/playwright';
import { NVDAKeyCodeCommands } from '@guidepup/guidepup';

const job = JSON.parse(readFileSync(new URL('./job.json', import.meta.url), 'utf8'));
const OUT = process.env.NVDA_OUT || path.resolve('out');
const QUERY = job.query || 'health'; // has results in the demo data
mkdirSync(OUT, { recursive: true });

// eSpeak NG, which comes with NVDA and speaks Polish and English: with the
// guest's OneCore voices (Polish only) NVDA says "English (not supported)"
// on text marked lang="en". The voice does not change the transcript; the
// switch of language does.
test.use({
  nvdaStartOptions: { capture: true, settings: { speech: { synth: 'espeak', espeak: { voice: 'pl' } } } },
  locale: 'pl-PL',
});
test.describe.configure({ mode: 'serial' });

/** A transcript: steps with what NVDA said for each. */
function transcript(nvda, file, title) {
  const lines = [`# ${title}`, `# ${new Date().toISOString()}`, ''];
  let seen = 0;
  const flush = async () => {
    const log = await nvda.spokenPhraseLog();
    for (const phrase of log.slice(seen)) {
      if (phrase.trim()) { // keys typed with capture off leave empty phrases
        lines.push(`  ${phrase}`);
      }
    }
    seen = log.length;
  };
  return {
    file,
    /** Runs fn (NVDA commands), then records what NVDA said meanwhile. */
    async step(label, fn) {
      await flush(); // anything said between steps, e.g. a page that loaded
      lines.push(`› ${label}`);
      try {
        await fn();
      } finally {
        await flush();
      }
    },
    note(text) {
      lines.push(`# ${text}`);
    },
    save() {
      writeFileSync(path.join(OUT, file), `${lines.join('\n')}\n`, 'utf8');
    },
  };
}

/**
 * Opens url and moves NVDA into the page. Guidepup's navigateToWebContent()
 * clicks the middle of the page to focus it; when that hits a link (the
 * login page of the plain theme), go back to url.
 */
async function open(page, nvda, url) {
  await page.goto(url, { waitUntil: 'load' });
  await nvda.navigateToWebContent();
  if (page.url() !== new URL(url).href) {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(1500); // NVDA reads the new page
  }
  // Guidepup ends on the first control after a click in the middle of the
  // window: a form field (iplweb's home: the banner's search scope) leaves
  // NVDA in focus mode, where the arrows and H say nothing. To the first
  // link then, and if H still says nothing, switch to browse mode.
  if (await page.evaluate(() => !document.activeElement?.matches('body, a'))) {
    await page.locator('a[href]').first().focus();
    await page.waitForTimeout(500);
  }
  await nvda.clearSpokenPhraseLog();
  await nvda.perform(NVDAKeyCodeCommands.moveToNextHeading);
  if ((await nvda.spokenPhraseLog()).every((p) => !p.trim())) {
    await nvda.perform(NVDAKeyCodeCommands.toggleBetweenBrowseAndFocusMode, { capture: false });
  }
  await nvda.press('Control+Home', { capture: false });
  await nvda.clearSpokenPhraseLog();
}

/** What the page looked like at the end of a path, next to its transcript. */
async function shot(page, t) {
  await page.screenshot({ path: path.join(OUT, t.file.replace(/\.txt$/, '.png')) });
}

/** Repeats an NVDA command n times as one step. */
async function times(n, fn) {
  for (let i = 0; i < n; i++) {
    await fn();
  }
}

for (const { name, base } of job.profiles) {
  test.describe(name, () => {
    test(`${name}: home page`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-home.txt`, `${name}: ${base}/`);
      try {
        await open(page, nvda, `${base}/`);
        await t.step('Insert+T (title)', () => nvda.perform(NVDAKeyCodeCommands.reportTitle));
        await t.step('↓ ×25 (read from the top)', () => times(25, () => nvda.next()));
        await t.step('Ctrl+Home, H ×10 (headings)', async () => {
          await nvda.press('Control+Home');
          await times(10, () => nvda.nextHeading());
        });
        await t.step('Ctrl+Home, D ×8 (landmarks)', async () => {
          await nvda.press('Control+Home');
          await times(8, () => nvda.nextLandmark());
        });
        await t.step('Ctrl+Home, Tab ×15 (keyboard focus)', async () => {
          await nvda.press('Control+Home');
          await times(15, () => nvda.press('Tab'));
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: search and results`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-search.txt`, `${name}: ${base}/search`);
      try {
        await open(page, nvda, `${base}/search`);
        await t.step('focus the search field, Insert+Tab (report focus)', async () => {
          await page.locator('input[data-quick-search="page"]').focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
        });
        await t.step(`type "${QUERY}"`, () => nvda.type(QUERY));
        await t.step('Enter (search)', async () => {
          await nvda.press('Enter');
          await page.waitForLoadState('load');
          await page.waitForTimeout(2000); // results load or change in place
        });
        await t.step('Escape (browse mode), H ×8 (headings)', async () => {
          await nvda.press('Escape');
          await times(8, () => nvda.nextHeading());
        });
        await t.step('↓ ×20 (first results)', () => times(20, () => nvda.next()));
        await t.step('Ctrl+Home, D ×8 (landmarks)', async () => {
          await nvda.press('Control+Home');
          await times(8, () => nvda.nextLandmark());
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: item page`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-item.txt`, `${name}: an item page`);
      try {
        await page.goto(`${base}/search?query=${encodeURIComponent(QUERY)}`, { waitUntil: 'load' });
        const href = await page.locator('main a[href*="/items/"], main a[href*="/entities/"]').first().getAttribute('href');
        const url = new URL(href, base).href;
        t.note(url);
        await open(page, nvda, url);
        await t.step('Insert+T (title)', () => nvda.perform(NVDAKeyCodeCommands.reportTitle));
        await t.step('H ×8 (headings)', () => times(8, () => nvda.nextHeading()));
        await t.step('Ctrl+Home, 1 (main heading), ↓ ×40 (metadata and files)', async () => {
          await nvda.press('Control+Home');
          await nvda.perform(NVDAKeyCodeCommands.moveToNextHeadingLevel1);
          await times(40, () => nvda.next());
        });
        await t.step('Ctrl+Home, K ×15 (links)', async () => {
          await nvda.press('Control+Home');
          await times(15, () => nvda.nextLink());
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: search suggestions while typing`, async ({ page, nvda }) => {
      // not on the home page: iplweb's portal hides the header's box there
      const t = transcript(nvda, `${name}-suggestions.txt`, `${name}: the header's search box, ${base}/community-list`);
      try {
        await open(page, nvda, `${base}/community-list`);
        await t.step('focus the header search, Insert+Tab (report focus)', async () => {
          await page.locator('header input[data-quick-search]').first().focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
        });
        // every key with its reply: what NVDA says when suggestions appear
        await t.step(`type "${QUERY.slice(0, 4)}", wait`, async () => {
          await nvda.type(QUERY.slice(0, 4));
          await page.waitForTimeout(2500);
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
        });
        await t.step('↓ ×4 (into the suggestions?)', () => times(4, () => nvda.press('ArrowDown')));
        await t.step('Escape', () => nvda.press('Escape'));
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: a filter on the results`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-filter.txt`, `${name}: ${base}/search?query=${QUERY}, an author filter`);
      try {
        await open(page, nvda, `${base}/search?query=${encodeURIComponent(QUERY)}`);
        const facet = page.locator('a[href*="f.author="]').first();
        await t.step('focus the first author filter, Insert+Tab (report focus)', async () => {
          await facet.focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
        });
        await t.step('Enter (apply it), wait', async () => {
          await nvda.press('Enter');
          await page.waitForTimeout(3000); // the results change in place, or the page loads
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
        });
        await t.step('Ctrl+Home, H ×6 (headings)', async () => {
          await nvda.press('Control+Home');
          await times(6, () => nvda.nextHeading());
        });
        await t.step('↓ ×12 (the applied filter and the first results)', () => times(12, () => nvda.next()));
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: browse by author`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-browse.txt`, `${name}: ${base}/browse/author`);
      try {
        await open(page, nvda, `${base}/browse/author`);
        await t.step('H ×3 (headings)', () => times(3, () => nvda.nextHeading()));
        await t.step('↓ ×20 (jump-to letters and the first authors)', () => times(20, () => nvda.next()));
        await t.step('focus the first author, Enter, wait', async () => {
          await page.locator('main a[href*="/browse/author?value="]').first().focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
          await nvda.press('Enter');
          await page.waitForLoadState('load');
          await page.waitForTimeout(1500);
        });
        await t.step('Escape, Insert+T (title), H ×4', async () => {
          await nvda.press('Escape');
          await nvda.perform(NVDAKeyCodeCommands.reportTitle);
          await times(4, () => nvda.nextHeading());
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: a page that does not exist`, async ({ page, nvda }) => {
      const t = transcript(nvda, `${name}-404.txt`, `${name}: ${base}/no-such-page`);
      try {
        await open(page, nvda, `${base}/no-such-page`);
        await t.step('Insert+T (title)', () => nvda.perform(NVDAKeyCodeCommands.reportTitle));
        await t.step('Ctrl+Home, 1 (main heading), ↓ ×6', async () => {
          await nvda.press('Control+Home');
          await nvda.perform(NVDAKeyCodeCommands.moveToNextHeadingLevel1);
          await times(6, () => nvda.next());
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });

    test(`${name}: log in`, async ({ page, nvda }) => {
      test.skip(!job.account, 'no account (local/a11y/demo.env)');
      const t = transcript(nvda, `${name}-login.txt`, `${name}: ${base}/login`);
      const { user, password } = job.account;
      try {
        await open(page, nvda, `${base}/login`);
        await t.step('H (heading)', () => nvda.nextHeading());
        await t.step('focus the e-mail field, Insert+Tab (report focus), type the e-mail', async () => {
          await page.locator('#login-email').focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
          await nvda.type(user, { capture: false });
        });
        await t.step('Tab (password), type a wrong password', async () => {
          await nvda.press('Tab');
          await nvda.type('wrong-password', { capture: false });
        });
        await t.step('Enter (submit)', async () => {
          await nvda.press('Enter');
          await page.waitForLoadState('load');
          await page.waitForTimeout(2000);
        });
        await t.step('Escape, Ctrl+Home, ↓ ×15 (the error)', async () => {
          await nvda.press('Escape');
          await nvda.press('Control+Home');
          await times(15, () => nvda.next());
        });
        await t.step('focus the password field, Insert+Tab, type the right password, Enter', async () => {
          await page.locator('#login-password').focus();
          await nvda.perform(NVDAKeyCodeCommands.reportCurrentFocus);
          await nvda.type(password, { capture: false });
          await nvda.press('Enter');
          await page.waitForLoadState('load');
          await page.waitForTimeout(2000);
        });
        await t.step('Escape, Insert+T (title), H ×5', async () => {
          await nvda.press('Escape');
          await nvda.perform(NVDAKeyCodeCommands.reportTitle);
          await times(5, () => nvda.nextHeading());
        });
      } finally {
        t.save();
        await shot(page, t);
      }
    });
  });
}
