# tv-player instructions

Pure DOM: no Solid, no framework. No network access (no fetch, no XHR). Slides render only from the strings and URLs the caller passes in.
Styling is classes in `src/player.css` only; never set inline styles from JS. HTML slides use `<iframe sandbox="">` with nothing added.
The TV runs Chrome 76. The TV build bundles this package: it lowers the CSS and polyfills the ECMAScript APIs (`.at()`, `replaceAll`, ...), but nothing polyfills DOM APIs (`replaceChildren`, `AbortSignal.timeout`) or lowers flex `gap`, `aspect-ratio`, `overflow: clip`. `compat` (`lint:typed`) reads the target and polyfill lists in `@j-os/config-oxlint/chrome76.data.json`, not the `browserslist` in `package.json`. To ban a DOM API, add it to that file's `domApis` and to `chrome76.json` (the test enforces the pair).
