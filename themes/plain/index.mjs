// plain's own look: light and dark colours as CSS custom properties.
//
// Colours only (theme.css). A theme is a plugin, so it can also override
// components — see themes/dspace or contrib/themes/forest for examples.
// Until 2026-12 this was the default theme, named "default"; THEME=default
// still selects it.

export default {
  name: 'theme-plain',
  setup(app) {
    app.style(new URL('./theme.css', import.meta.url));
  },
};
