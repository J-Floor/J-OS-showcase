# J-OS

The J-Floor operating system — the community's admin console, member lifecycle,
and door access, built on [SolidJS](https://solidjs.com) +
[Convex](https://convex.dev).

## Where things live

| Path                                                       | What                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------- |
| [`apps/web`](apps/web)                                     | The web app + Convex backend (the product)                        |
| [`apps/landing-page`](apps/landing-page)                   | The public landing site, deployed to Cloudflare Pages             |
| [`packages/design-system`](packages/design-system)         | `@j-os/design-system` — SolidJS + Ark UI components and tokens    |
| [`packages/config-vite`](packages/config-vite)             | Shared Vite helpers: the Solid plugin and Solid test inlining     |
| [`packages/config-oxlint`](packages/config-oxlint)         | Shared oxlint config and the Chrome 76 data                       |
| [`packages/config-stylelint`](packages/config-stylelint)   | Shared Stylelint config                                           |
| [`packages/config-typescript`](packages/config-typescript) | Shared `tsconfig` bases                                           |
| [`scripts`](scripts)                                       | Repo tooling: quality gates, the public-mirror leak gate, staging |
| [`docs`](docs)                                             | Member lifecycle and design-system notes                          |

Legacy code that is kept but not built lives in [`legacy/`](legacy).

## Quick start

```bash
bun install
bun run --filter @j-os/web dev
```

`bun install` downloads the prebuilt tools that the checks and builds use. On
Linux (x64 and arm64) and on Macs with Apple silicon you need no Rust. An Intel
Mac needs Rust to build the repository's own tools with
`bun run native:build <tool>`. The web app does not build on Windows yet: the
Solid compiler and Sass have no Windows build.

[`apps/web/README.md`](apps/web/README.md) covers the rest: signing in, seeding
fake users, impersonating roles, and the
[operator commands](apps/web/README.md#operator-commands-cli-only) that have no
button in the app (door revoke, migrations and backfills, the Notion import,
cron maintenance, deployment inspection).

## Set up the jfloor CLI for your agent

1. `cd` into your clone of this repo.
2. Start your agent and tell it: "install the jfloor CLI and sign me in".
3. Open the link it shows you and approve it with your board account.

## Harness

**Formatting.** [oxfmt](https://oxc.rs/docs/guide/usage/formatter) formats
every package and sorts `package.json` keys. CI runs it and commits the fix.

**Lint.** oxlint, `bun run lint:typed` and Stylelint fail on any warning.

- oxlint: the native rules in each package's `.oxlintrc.json`, which extends
  `packages/config-oxlint/base.json`. oxlint runs no type-aware rules.
- `lint:typed`: a Rust port of tsgolint (stanlrt/tsrs `tsrs-lint`), one type
  program per package. The runner itself is Rust too (`tsrs-lint jos`); a small
  bun loader only imports each package's `lint-typed.config.ts`. It runs the type-aware `typescript/*` rules
  (`packages/lint-typed/src/presets.ts`) and the rules ported from the old
  ESLint setup (`sonarjs`, `solid`, `unicorn`, `boundaries`, `compat`).
- Disables: both linters take the one `oxlint-disable…` prefix, with a reason
  after ` -- `. A comment names either typed rules or oxlint rules, never both.
  Each linter reports its own disables that suppress nothing.
- Custom rules, run by `lint:typed`: an unhandled `neverthrow` `Result` is an
  error, and an unbounded `.collect()` inside a Convex mutation is an error.
- Stylelint: SCSS standard config plus defensive-CSS, logical-properties,
  strict-value (colors, spacing, type and shadows must use tokens), and
  high-performance-animation plugins.

**Types and tests.** The pinned stanlrt/tsrs compiler type-checks every
package exactly as `tsc` 7.0.2 does (`packages/lint-typed/src/typecheck.ts`), and
Vitest runs sharded in CI, with `convex-test` for backend functions.

**Code health.** [fallow](https://github.com/fallow-rs/fallow) fails CI on
dead code and duplication. A weekly sweep adds structural duplication
(dryer) and CRAP risk scores from coverage (crapper). On a pull request, small
changes to the touched code show whether the tests notice them
(`scripts/quality/check-changes.ts`, report only); `scripts/quality/full-pass.ts`
does the same for the whole code base on a strong machine. The gate is one Rust binary (`crates/jos-quality`), which `bun install`
downloads. `bun run quality` runs fallow,
the duplication gate, and the coverage plus risk-score sweep locally.

**Rust tools.** The Rust crates in `crates/` are built in CI. When a pull
request changes a crate, CI builds the tools, publishes them, and commits their
hashes to `packages/native/pin.json` on that branch. After CI commits the pins,
pull before you push again. To build a tool yourself, install Rust and run
`bun run native:build <tool>`.

**Security.** CI runs a dependency audit. `bun run leaks` looks for secrets and
personal data with [leak-lint](https://github.com/stanlrt/leak-lint), in CI and
before every `git push`.

## Runtime

Bun is the package manager and the runtime for all repo tooling: Vite, Vitest,
tsc, oxlint, Stylelint, oxfmt, the Convex CLI and wrangler. Every package with
scripts has a `bunfig.toml` with `[run] bun = true`, so `bun run <script>` runs
a tool on Bun even when its binary asks for `node`. One-off CLIs run with
`bunx`; add `--bun` to force Bun on a machine that also has Node (CI does).
No repo tool runs on Node.

Editor integrations (Vitest extension, the oxc extension, tsserver) start their own Node
process; that is expected.

## Dev Container

Open the repo in Cursor or VS Code and **Reopen in Container**. The image is
Debian + the Bun version pinned in `package.json`. Convex stays on your
**remote** cloud dev deployment (no local backend).

After the container is created:

```bash
bunx convex login
bun run --filter @j-os/web dev
```

Open the login URL on the host if the container cannot launch a browser. Then
follow seeding, `SITE_URL`, and magic links in
[`apps/web/README.md`](apps/web/README.md).

## Credits

Designed and built by [Stanislas Laurent](https://stanlrt.tech) ([@stanlrt](https://github.com/stanlrt)) for J floor.

## License

All rights reserved; no licence is granted. The public `J-Floor/J-OS-showcase`
repository is a read-only mirror of this one, without the design docs.
