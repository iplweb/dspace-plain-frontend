// A fake DSpace REST API with metadata in two languages
// (test/fixtures/multilingual.mjs: communities and collections titled in
// Polish and English, an item with abstracts and keywords in both and a
// discipline tagged pl) on top of the portal demo (test/e2e/portal-demo.mjs),
// for test/e2e/metadata_languages.py. Read-only.
//
//   node test/e2e/languages-demo.mjs 4497        # REST on http://127.0.0.1:4497/server

import { portalDemo } from './portal-demo.mjs';
import { serveMultilingual } from '../fixtures/multilingual.mjs';

export async function languagesDemo(port = 0) {
  const dspace = await portalDemo(port);
  serveMultilingual(dspace);
  return dspace;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dspace = await languagesDemo(Number(process.argv[2] ?? 4497));
  console.log(`languages demo REST: ${dspace.rest}`);
}
