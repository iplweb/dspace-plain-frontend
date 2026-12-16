// Labels of DSpace's access condition names. DSpace sends the names of its
// AccessConditionOption beans (access-conditions.xml: openaccess, lease,
// embargo, administrator, often restricted) in accessConditionOptions and
// bulkaccessconditionoptions, and dspace-angular shows them as they are.
// Plain shows them in the language of the page wherever it lists or offers
// access conditions (submission upload and item access, file edit, the
// item's access control task, bulk access). A name without a label (a
// site's own option) stays as DSpace sends it; a site can label it, or
// relabel the stock ones, with app.messages({ pl: { 'access.condition.<name>': … } }).

const MESSAGES = {
  en: {
    'access.condition.openaccess': 'Open access',
    'access.condition.lease': 'Lease (until date)',
    'access.condition.embargo': 'Embargo (from date)',
    'access.condition.administrator': 'Administrator only',
    'access.condition.restricted': 'Restricted',
  },
  pl: {
    'access.condition.openaccess': 'Dostęp otwarty',
    'access.condition.lease': 'Dostęp czasowy (do daty)',
    'access.condition.embargo': 'Embargo (od daty)',
    'access.condition.administrator': 'Tylko administrator',
    'access.condition.restricted': 'Dostęp ograniczony',
  },
};

const registered = new WeakSet();

/** Registers the labels once per app (a later plugin does not undo a site's own texts). */
export function useAccessConditionMessages(app) {
  if (registered.has(app)) {
    return;
  }
  registered.add(app);
  app.messages(MESSAGES);
}

/**
 * The label of an access condition name in the page's language; the name
 * itself when there is none.
 * @param {(key: string) => string} t  ctx.t
 * @param {string} name  e.g. 'openaccess'
 */
export function accessConditionLabel(t, name) {
  const key = `access.condition.${name}`;
  const text = t(key);
  return text === key ? name : text;
}
