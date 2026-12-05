// @ts-check
import baseConfig from "./stylelint.config.js";

const CHROME_76 = "The Tizen TV runs Chrome 76.";

/**
 * A rule defined twice replaces the first, so the TV entries below extend the
 * base config's own entry (and keep its options and severity) instead.
 * @param {string} name
 * @returns {[any, any]}
 */
function baseRule(name) {
	return /** @type {[any, any]} */ (baseConfig.rules?.[name]);
}
const [baseValues, baseValueOptions] = baseRule(
	"declaration-property-value-disallowed-list"
);
const [basePseudoClasses, basePseudoClassOptions] = baseRule(
	"selector-pseudo-class-disallowed-list"
);

/**
 * Compatibility lint for the Tizen TV (Chrome 76), shared by apps/tv and
 * packages/tv-player (the player's CSS is bundled into the TV app).
 *
 * The TV build runs the CSS through Vite's LightningCSS with the chrome76
 * target, so it lowers many modern features. The plugin (which reads the
 * browserslist in each package.json) still reports them, so the features
 * checked in the built CSS are ignored below, and the parts of those groups the
 * build does not lower are banned by name. The bans also cover what neither the
 * plugin nor LightningCSS handles (versions from MDN browser-compat-data).
 * @type {import('stylelint').Config}
 */
export default {
	plugins: ["stylelint-no-unsupported-browser-features"],
	rules: {
		"plugin/no-unsupported-browser-features": [
			true,
			{
				severity: "error",
				ignore: [
					// Flattened into plain selectors.
					"css-nesting",
					// inset, margin/padding/border-inline|block and the logical radii become physical properties. float/clear inline-start|end are not lowered: banned below.
					"css-logical-props",
					// (width >= 600px) becomes (min-width: 600px).
					"css-media-range-syntax",
					// :not(.a, .b) becomes :not(:is(.a, .b)) with a :-webkit-any() twin.
					"css-not-sel-list",
					// :is() gets a :-webkit-any() twin, which Chrome 76 supports. :where() is not lowered: banned below.
					"css-matches-pseudo",
					// text-decoration: underline 2px red is split into longhands. text-decoration-thickness and text-underline-offset are not lowered: banned below.
					"text-decoration",
					// Partial only because of overflow: clip, banned below; overflow: hidden works.
					"css-overflow",
				],
			},
		],
		"property-disallowed-list": [
			[
				// Flex gap is Chrome 84 and the plugin only sees it next to display: flex in the same rule.
				"gap",
				"row-gap",
				"column-gap",
				"aspect-ratio",
				"translate",
				"rotate",
				"scale",
				"accent-color",
				"contain-intrinsic-size",
				"/^contain-intrinsic-(inline|block)-size$/",
				"/^overscroll-behavior-(inline|block)$/",
				"/^overflow-(inline|block)$/",
				"text-decoration-thickness",
				"text-underline-offset",
			],
			{
				severity: "error",
				message: (/** @type {string} */ property) =>
					/gap$/.test(property)
						? `${CHROME_76} It has no flex gap: space the items with margins.`
						: `${CHROME_76} "${property}" is newer and neither the build lowers it nor the browserslist data reports it.`,
			},
		],
		"declaration-property-value-disallowed-list": [
			{
				...baseValues,
				"/^overflow(-x|-y)?$/": ["/\\bclip\\b/"],
				"/^(float|clear)$/": ["/^inline-(start|end)$/"],
			},
			{
				...baseValueOptions,
				message: (
					/** @type {string} */ property,
					/** @type {string} */ value
				) =>
					/^(overflow|float|clear)/.test(property) &&
					/\bclip\b|^inline-(start|end)$/.test(value)
						? `${CHROME_76} "${property}: ${value}" needs a newer Chrome (clip 90, inline-start|end 118). Use hidden, left or right.`
						: `Unexpected value "${value}" for property "${property}"`,
			},
		],
		"selector-pseudo-class-disallowed-list": [
			[...basePseudoClasses, "where"],
			{
				...basePseudoClassOptions,
				message: (/** @type {string} */ name) =>
					/where/.test(name)
						? `${CHROME_76} :where() needs Chrome 88. Use a class or :is().`
						: basePseudoClassOptions.message,
			},
		],
	},
};
