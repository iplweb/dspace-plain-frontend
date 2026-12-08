# markdown-it 14.3.1 (vendored)

`markdown-it.cjs` is `dist/markdown-it.js` of the npm package
`markdown-it@14.3.1`, unchanged (only renamed to `.cjs` so Node loads it as
CommonJS inside this `"type": "module"` package). It is the version
dspace-angular 10.1 locks (`package-lock.json`), so plain renders Markdown
with the same parser and options as Angular's `MarkdownDirective`
(`plugins/common/markdown.mjs`). The file is only read on the server; it is
never sent to browsers.

- npm tarball integrity (same as Angular's lockfile):
  `sha512-4Ej49aYTDFIQ+uBkfX8GBvJGccoARxxPep+7aWTs55ozbjQJpW9M26Fe53vnGgvLeVzva/amzjQQaQu9w0vMhA==`
- sha256 of `markdown-it.cjs`:
  `bd460818b85eae6cef83636a53faa4c68a0f2919a4f63ad02b697f3436584b15`

The bundle includes its dependencies: mdurl, uc.micro, linkify-it,
punycode.js (MIT) and entities (BSD-2-Clause, `LICENSE-entities`).
markdown-it itself: MIT, `LICENSE`.

To update: `npm pack markdown-it@<version>`, check `dist.integrity`, copy
`package/dist/markdown-it.js` here as `markdown-it.cjs`, update both hashes
and the test in test/markdown.test.mjs that pins the sha256.
