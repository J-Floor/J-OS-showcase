// Records the reference output of the previous linter: Stylelint 17.16.0 with
// the old JavaScript configs, over every fixture. Run it in a checkout that
// still has Stylelint installed (the pinned reference commit):
//
//   node record-stylelint.mjs <reference-checkout> <out-dir>
//
// Fixtures live in fixtures/<class>/<name><extension of the class>; a
// fixture of the landing-tokens class is named tokens.scss inside a folder.
// The goldens are written to <out-dir>/<class>/<name>.json.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [reference, outDir] = process.argv.slice(2);
if (!reference || !outDir) throw new Error("usage: record-stylelint.mjs <reference-checkout> <out-dir>");
const here = dirname(new URL(import.meta.url).pathname);
const classes = JSON.parse(readFileSync(join(here, "classes.json"), "utf8"));
const require = createRequire(join(reference, "package.json"));
const stylelintPath = require.resolve("stylelint", { paths: [join(reference, "apps/web")] });
const { default: stylelint } = await import(pathToFileURL(stylelintPath).href);

function* files(dir) {
	for (const name of readdirSync(dir).sort()) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) yield* files(path);
		else yield path;
	}
}

for (const [klass, { package: pkg }] of Object.entries(classes)) {
	const root = join(here, "fixtures", klass);
	let any = true;
	try {
		statSync(root);
	} catch {
		any = false;
	}
	if (!any) continue;
	for (const file of files(root)) {
		const relativePath = relative(root, file);
		const cwd = join(reference, pkg);
		const result = await stylelint.lint({
			code: readFileSync(file, "utf8"),
			codeFilename: join(cwd, "src/fixtures", relativePath),
			cwd,
			configFile: join(cwd, "stylelint.config.js"),
		});
		const [first] = result.results;
		const record = {
			warnings: first.warnings,
			parseErrors: first.parseErrors,
			invalidOptionWarnings: first.invalidOptionWarnings,
			deprecations: first.deprecations,
			errored: first.errored,
		};
		const target = join(outDir, klass, `${relativePath}.json`);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, `${JSON.stringify(record, null, "\t")}\n`);
	}
}
