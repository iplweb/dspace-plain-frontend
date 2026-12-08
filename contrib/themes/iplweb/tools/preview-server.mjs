#!/usr/bin/env node
// Development tool: runs dspace-plain-frontend with the iplweb theme and lets
// any page be shown in any ready-made set, layout or palette without
// publishing anything — for screenshots and for checking the variants.
//
//   PORT=4436 REST=… node contrib/themes/iplweb/tools/preview-server.mjs
//   http://localhost:4436/search?_ap_preset=gallery
//   http://localhost:4436/?_ap_layout=sidebar&_ap_palette=night&_ap_mode=dark
//
// Never use it in production: any visitor can switch the look.

import { createServer } from '../../../../src/core/server.mjs';
import { buildApp, loadConfig } from '../../../../src/main.mjs';
import { presetById } from '../engine/presets.mjs';
import { composeTheme } from '../engine/schemes.mjs';

const config = await loadConfig();
config.theme = './contrib/themes/iplweb/index.mjs';
config.cache = { ...config.cache, max: 0 };
const app = await buildApp(config);
const designerPreview = app.appearancePreview;
app.appearancePreview = (ctx) => {
  const q = ctx.query;
  const mode = ['light', 'dark'].includes(q.get('_ap_mode')) ? q.get('_ap_mode') : null;
  if (q.get('_ap_preset')) {
    const preset = presetById(q.get('_ap_preset'));
    return preset ? { theme: preset.theme, mode } : null;
  }
  if (q.get('_ap_layout') || q.get('_ap_palette')) {
    return { theme: composeTheme(q.get('_ap_layout') ?? 'classic', q.get('_ap_palette') ?? 'dspace'), mode };
  }
  return designerPreview?.(ctx) ?? null;
};
createServer(app).listen(config.port, config.host, () => {
  console.log(`iplweb preview server http://localhost:${config.port}  REST ${config.rest}`);
});
