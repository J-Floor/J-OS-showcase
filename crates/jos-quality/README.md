# jos-quality

The J-OS quality gate as one Rust binary: duplication (dryer), CRAP risk scores (crapper), the
package inventory, the icon subset check and the icon names the code uses (`icons-used`, read
by the font build). dryer and crapper run as libraries from the `stanlrt/ub-tools-rs` fork; Oxc
parses TypeScript; Allsorts reads the icon fonts.

```
jos-quality [--repo <dir>] packages | roots <pkg> | dry-files | dry
                         | crap <pkg> [changedList] [--coverage-dir d]
                         | code-health <baseRef|""> <true|false> [--coverage-root d]
                         | sweep [--coverage-root d] | coverage-packages | icons-check | icons-used
```

Check it with `bun run rust` (fmt, clippy, tests); CI runs the same in the `Rust workspace` job.

## Coverage input

Per scored package, in `<pkg>/coverage` (or `<coverage-root>/<pkg>`): one merged `lcov.info` and
`completeness.json` (`version`, `package`, `lcov`, `lcovSha256`, `complete`, `inputs.expected/merged`,
and one `files[]` entry per scored source file: `measured` with its source `sha256`, or
`unmeasured` with a `reason`), produced by `jos-coverage report` from `turbo-test` run units
(`.turbo-test/run/`). The gate refuses to score when anything is missing, stale or inconsistent.
A record with zero hits is valid zero coverage; an `unmeasured` file scores 0%.
