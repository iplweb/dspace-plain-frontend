// plain's own look: light and dark colours as CSS custom properties.
//
// Default theme: colours only (theme.css). A theme is a plugin, so it can also
// override components — see contrib/themes/forest for an example.

export default {
  name: 'theme-default',
  setup(app) {
    app.style(new URL('./theme.css', import.meta.url));
  },
};
