// Writes a sample event slide and its files to a folder, laid out like the
// pack's assets (the page sits at the folder root so its `assets/...` links
// resolve), to look at in a browser at 3840x2160:
//   bun scripts/render-event-slide.ts [--out <dir>] [--picture <image>] [--long] [--name <text>] [--two-day] [--no-qr] [--phase soon|live|past]
// Without --out it writes to a temp folder, not the repo.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { err, ok, type Result } from "neverthrow";

import { utcFromLocal } from "../convex/lib/time.ts";
import { eventSlideHtml, pastFrom } from "../convex/lib/tv/eventSlide.ts";
import {
	EVENT_FONT_KEYS,
	eventFontFaces,
	eventSlidePaths,
	fontBytes,
} from "../convex/lib/tv/eventSlideFiles.ts";
import { imageExtension, packContentType } from "../convex/lib/tv/packPaths.ts";

const STARTS_LOCAL = "2026-12-03T18:30:00+01:00[Europe/Zurich]";
const SAME_DAY_ENDS_LOCAL = "2026-12-03T21:00:00+01:00[Europe/Zurich]";
const TWO_DAY_ENDS_LOCAL = "2026-12-04T02:00:00+01:00[Europe/Zurich]";
const STARTS_AT = utcFromLocal(STARTS_LOCAL);
const { values } = parseArgs({
	options: {
		out: { type: "string" },
		picture: { type: "string" },
		long: { type: "boolean", default: false },
		name: { type: "string" },
		"two-day": { type: "boolean", default: false },
		"no-qr": { type: "boolean", default: false },
		phase: { type: "string", default: "soon" },
	},
});
const ENDS_LOCAL = values["two-day"] ? TWO_DAY_ENDS_LOCAL : SAME_DAY_ENDS_LOCAL;
const ENDS_AT = utcFromLocal(ENDS_LOCAL);
/** A moment inside each state, for `--phase`. */
const MOMENTS: Record<string, number> = {
	soon: STARTS_AT - 1,
	live: STARTS_AT + 1,
	past: pastFrom(ENDS_AT),
};
const phase = values.phase;
const now = Object.hasOwn(MOMENTS, phase) ? MOMENTS[phase] : undefined;
const out = resolve(values.out ?? join(tmpdir(), "event-slide"));
const extension = values.picture
	? // oxlint-disable-next-line eslint/no-restricted-properties -- file extension matching, not UI text
		imageExtension(packContentType(values.picture.toLowerCase()))
	: undefined;
const SAMPLE_EVENT = "sampleevent00000000000000000000";
const SAMPLE_PICTURE = "samplepicture000000000000000000";
const LONG_DESCRIPTION_REPEATS = 6;
const paths = eventSlidePaths(
	SAMPLE_EVENT,
	extension === undefined
		? undefined
		: { pictureId: SAMPLE_PICTURE, extension }
);

const NAME =
	values.name ??
	(values.long
		? "Founders breakfast with the climate tech investors of Zurich and Basel"
		: "Demo night");
const DESCRIPTION = values.long
	? "Ten teams show what they built this autumn, five minutes each, then questions from the room. ".repeat(
			LONG_DESCRIPTION_REPEATS
		)
	: "Ten teams show what they built.\nDrinks after.";
const SIGN_UP_URL = values["no-qr"]
	? undefined
	: `https://example.com/events/${SAMPLE_EVENT}`;

function put(path: string, bytes: string | Uint8Array): void {
	const target = join(out, path);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, bytes);
}

/** Writes the sample slide and returns the path of its page. */
function main(): Result<string, string> {
	if (now === undefined) return err("--phase is soon, live or past");
	if (values.picture && extension === undefined)
		return err("--picture must be a png, jpg, webp or gif image");
	put(
		"index.html",
		eventSlideHtml(
			{
				name: NAME,
				description: DESCRIPTION,
				startsAt: STARTS_AT,
				endsAt: ENDS_AT,
				startsAtLocal: STARTS_LOCAL,
				endsAtLocal: ENDS_LOCAL,
				picture: paths.picture,
				fonts: eventFontFaces(paths),
				signUpUrl: SIGN_UP_URL,
			},
			now
		)
	);
	for (const key of EVENT_FONT_KEYS) put(paths.fonts[key], fontBytes(key));
	if (values.picture && paths.picture) {
		mkdirSync(dirname(join(out, paths.picture)), { recursive: true });
		copyFileSync(values.picture, join(out, paths.picture));
	}
	return ok(join(out, "index.html"));
}

main().match(
	(page) => {
		process.stdout.write(`${page}\n`);
	},
	(message) => {
		process.stderr.write(`${message}\n`);
		process.exitCode = 1;
	}
);
