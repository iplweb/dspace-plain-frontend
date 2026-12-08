// External login, step 3 (plugins/auth/external.mjs): DSpace left its login
// in a cookie on the REST API's domain that only this browser can send. Make
// the calls dspace-angular makes after an external login, with credentials,
// and hand the token to this site in a form post (never in a URL).
(() => {
  const form = document.getElementById('external-login');
  if (!form) return;
  document.getElementById('external-login-wait').hidden = false;
  const rest = form.dataset.rest.replace(/\/$/, '');
  const finish = (token, problem) => {
    form.elements.token.value = token || '';
    form.elements.problem.value = problem || '';
    form.submit();
  };
  (async () => {
    // a CSRF token for the POST (Angular: BrowserXSRFService.initXSRFToken)
    const csrf = await fetch(`${rest}/api/security/csrf`, { credentials: 'include' });
    const xsrf = csrf.headers.get('DSPACE-XSRF-TOKEN');
    // is the browser logged in through DSpace's cookie? (Angular: checkAuthenticationCookie)
    const status = await fetch(`${rest}/api/authn/status`, { credentials: 'include', headers: { Accept: 'application/json' } });
    if (!status.ok || !(await status.json()).authenticated) {
      finish('', `not authenticated at DSpace (status ${status.status})`);
      return;
    }
    // exchange the cookie for the token (Angular: refreshAuthenticationToken(null) -> POST /api/authn/login)
    const login = await fetch(`${rest}/api/authn/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', ...(xsrf ? { 'X-XSRF-TOKEN': xsrf } : {}) },
    });
    const token = (login.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    finish(token, token ? '' : `no token from POST /api/authn/login (status ${login.status})`);
  })().catch((error) => {
    // network or CORS failure: report it to the server, which logs it and shows the login page
    console.error('external login:', error);
    finish('', `${error.name}: ${error.message}`);
  });
})();
