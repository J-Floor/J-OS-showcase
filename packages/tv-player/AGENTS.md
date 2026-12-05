# tv-player instructions

Pure DOM: no Solid, no framework. No network access (no fetch, no XHR). Slides render only from the strings and URLs the caller passes in.
Styling is classes in `src/player.css` only; never set inline styles from JS. HTML slides use `<iframe sandbox="">` with nothing added.
The TV runs Chrome 76. The TV build bundles this package: it lowers the CSS and polyfills the ECMAScript APIs (`.at()`, `replaceAll`, ...), but nothing polyfills DOM APIs (`replaceChildren`, `AbortSignal.timeout`) or lowers flex `gap`, `aspect-ratio`, `overflow: clip`. `eslint-plugin-compat`, `stylelint-no-unsupported-browser-features` and `@j-os/config-eslint/chrome76.js` / `@j-os/config-stylelint/chrome76.js` report those, and `src/chrome76.setup.ts` removes the DOM ones in tests.
