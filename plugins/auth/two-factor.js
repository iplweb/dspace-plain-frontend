// Security keys (WebAuthn) for the two-factor login: asks the browser for the
// key's answer, puts it as JSON into the form's hidden field and sends the
// form. data-key="get": log in or confirm; data-key="create": add a key.
(() => {
  const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const descriptors = (list) => (list || []).map((d) => ({ ...d, id: bytes(d.id) }));

  async function get(options) {
    const c = await navigator.credentials.get({
      publicKey: { ...options, challenge: bytes(options.challenge), allowCredentials: descriptors(options.allowCredentials) },
    });
    return {
      type: c.type,
      id: c.id,
      response: {
        authenticatorData: text(c.response.authenticatorData),
        clientDataJSON: text(c.response.clientDataJSON),
        signature: text(c.response.signature),
        userHandle: c.response.userHandle && c.response.userHandle.byteLength ? text(c.response.userHandle) : null,
      },
      clientExtensionResults: c.getClientExtensionResults(),
    };
  }

  async function create(options) {
    const c = await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: bytes(options.challenge),
        user: { ...options.user, id: bytes(options.user.id) },
        excludeCredentials: descriptors(options.excludeCredentials),
      },
    });
    return {
      type: c.type,
      id: c.id,
      response: {
        attestationObject: text(c.response.attestationObject),
        clientDataJSON: text(c.response.clientDataJSON),
        transports: c.response.getTransports ? c.response.getTransports() : [],
      },
      clientExtensionResults: c.getClientExtensionResults(),
    };
  }

  for (const button of document.querySelectorAll('button[data-key]')) {
    const box = button.closest('[data-public-key]');
    const { form } = button;
    const message = form.querySelector('[role="alert"]');
    const show = (problem) => {
      message.textContent = problem;
      message.hidden = false;
    };
    button.hidden = false;
    button.addEventListener('click', async () => {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        show(box.dataset.unsupported); // an old browser, or not HTTPS
        return;
      }
      message.hidden = true;
      button.disabled = true;
      try {
        const options = JSON.parse(box.dataset.publicKey);
        const field = button.dataset.key === 'create' ? 'credential' : 'assertion';
        form.elements[field].value = JSON.stringify(await (button.dataset.key === 'create' ? create : get)(options));
        form.submit(); // without the check of the (empty) code field
      } catch (error) {
        // cancelled, timed out, or a key of another account
        console.warn('security key:', error);
        show(box.dataset.failed);
        button.disabled = false;
      }
    });
  }
})();
