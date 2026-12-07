// All administration plugins (dspace-angular's admin sidebar, 1:1). Each one
// takes over its sidebar entries with app.menu(…, { id, href }). Listing them
// here keeps plain.config.mjs to one line; load them one by one instead to
// pick only some.

const PLUGINS = [
  '../admin-common/index.mjs',
  '../admin-processes/index.mjs', // processes, new process, import/export, curation tasks
  '../admin-access/index.mjs', // e-people, groups, bulk access control
  '../admin-registries/index.mjs', // metadata schemas and fields, bitstream formats
  '../admin-site/index.mjs', // health, system-wide alerts, CMS texts, end user agreement
  '../admin-reports/index.mjs', // content reports, audit log
  '../admin-search/index.mjs', // admin search
  '../admin-notifications/index.mjs', // quality assurance, publication claim
  '../admin-ldn/index.mjs', // COAR notify: LDN services, notify dashboard
];

export default {
  name: 'admin-all',
  async setup(app) {
    for (const p of PLUGINS) {
      await app.use(new URL(p, import.meta.url).href);
    }
  },
};
