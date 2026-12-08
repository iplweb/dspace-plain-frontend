// dspace-iplweb news editor (page script of /admin/news/<id>): the address
// follows the title until it is typed by hand (new items), the "make the
// address from the title" button works without a round trip, and the text
// length is counted while typing. The form works without this script.
(() => {
  const form = document.querySelector('[data-news-editor]');
  if (!form) {
    return;
  }
  const title = form.querySelector('[data-news-title]');
  const slug = form.querySelector('[data-news-slug]');
  const button = form.querySelector('[data-news-slug-button]');
  const taken = new Set(JSON.parse(form.dataset.taken || '[]'));
  const MAX = 80;

  // the same rules as slugify/uniqueSlug in contrib/plugins/iplweb-news/model.mjs
  const slugify = (text) => String(text || '')
    .replace(/[łŁ]/g, 'l').replace(/[ßẞ]/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[đĐ]/g, 'd')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX).replace(/-+$/, '');
  const unique = (text) => {
    const base = slugify(text);
    if (!base) {
      return '';
    }
    if (!taken.has(base)) {
      return base;
    }
    for (let i = 2; ; i += 1) {
      const candidate = `${base.slice(0, MAX - String(i).length - 1).replace(/-+$/, '')}-${i}`;
      if (!taken.has(candidate)) {
        return candidate;
      }
    }
  };

  let touched = !form.dataset.new || slug.value !== '';
  if (title && slug) {
    title.addEventListener('input', () => {
      if (!touched) {
        slug.value = unique(title.value);
      }
    });
    slug.addEventListener('input', () => {
      touched = true;
    });
  }
  if (button) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      slug.value = unique(title.value);
      touched = false;
      slug.focus();
    });
  }

  const size = form.querySelector('[data-news-size]');
  const source = form.querySelector('textarea[name="html"]');
  if (size && source) {
    const max = Number(size.dataset.max);
    const update = () => {
      const used = source.value.length;
      size.textContent = size.dataset.template.replace('{used}', used).replace('{max}', max);
      size.classList.toggle('over', used > max);
    };
    // the visual editor writes the source back into the textarea on input
    source.addEventListener('input', update);
    form.addEventListener('input', update);
    form.addEventListener('keyup', update);
  }
})();
