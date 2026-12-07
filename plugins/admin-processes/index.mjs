// Processes, batch import/export and curation tasks (dspace-angular's
// process-page, admin-import-*-page, export modals, admin-curation-tasks).

import { useAdminCommon } from '../admin-common/index.mjs';
import { registerBatch } from './batch.mjs';
import { registerCuration } from './curation.mjs';
import { registerProcesses } from './processes.mjs';

const messages = {
  en: {
    'admin.batch-import.selected': 'Selected collection',
    'admin.batch-import.source': 'Source',
  },
  pl: {
    'admin.batch-import.selected': 'Wybrana kolekcja',
    'admin.batch-import.source': 'Źródło',
  },
};

export default {
  name: 'admin-processes',
  setup(app) {
    useAdminCommon(app);
    app.messages(messages);
    registerProcesses(app);
    registerBatch(app);
    registerCuration(app);
  },
};
