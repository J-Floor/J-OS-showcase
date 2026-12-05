import { removeChrome76DomApis } from "@j-os/config-eslint/chrome76.setup.ts";

// Removes the DOM APIs Chrome 76 lacks, so a test fails where the TV would throw.
removeChrome76DomApis();
