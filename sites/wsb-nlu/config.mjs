// WSB-NLU: plain only for readers; logging in, depositing and administration
// stay in the panel (dspace-angular, ANGULAR_URL). Without plugins/auth the
// header's "Log in" is a link to LOGIN_URL (the panel's /login), and nginx
// sends /login, /mydspace, /submit, /admin/… on the main domain to the panel.
import base from '../../plain.config.mjs';

const PANEL_ONLY = new Set([
  'auth', 'edit-item', 'edit-bitstream', 'resource-policies', 'admin-menu',
  'edit-community', 'edit-collection', 'account', 'admin-all', 'mydspace',
  'workflow', 'submission',
]);

export default {
  ...base,
  plugins: base.plugins.filter((p) => !PANEL_ONLY.has(p)),
};
