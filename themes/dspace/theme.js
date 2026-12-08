// dspace theme: the menu button of the header on phones opens and closes the navigation.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-nav-toggle]');
  if (!button) {
    return;
  }
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  button.closest('.site-header').classList.toggle('nav-open', open);
});
