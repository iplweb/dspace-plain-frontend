// Light / dark switch: cycles auto -> dark -> light, remembered in localStorage.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-scheme-toggle]');
  if (!button) {
    return;
  }
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const current = root.dataset.scheme || system;
  const next = current === 'dark' ? 'light' : 'dark';
  if (next === system) {
    delete root.dataset.scheme;
    localStorage.removeItem('ungular-scheme');
  } else {
    root.dataset.scheme = next;
    localStorage.setItem('ungular-scheme', next);
  }
});

// <select data-autosubmit> submits its form on change (forms also work without JS).
document.addEventListener('change', (event) => {
  if (event.target.matches('select[data-autosubmit]')) {
    event.target.form.submit();
  }
});
