const OURS = /\bj[\s-]*floor\b|\bjosefstr(?:asse|aße|\.)?\s*206[a-z]?\b/gi;
const NOT_A_WORD = /[^\p{L}\p{N}]+/u;
/** A postcode, a district or a floor: "8005", "Kreis 5", "2nd floor", "2. Stock". */
const NUMBER = /^\d+(?:st|nd|rd|th)?$/;
/** Words around "J floor" that name no other place: "at the J floor", "J floor, kitchen". */
const SMALL_WORDS = new Set(
	"at the our in im am bei beim kreis floor stock og eg kitchen room community space".split(
		" "
	)
);

type Place = "here" | "elsewhere" | "hidden";

/** The fields a place is judged by; each may be absent. */
type PlaceFields = {
	isOnline?: boolean | undefined;
	venue?: string | undefined;
	street?: string | undefined;
	city?: string | undefined;
	region?: string | undefined;
	postalCode?: string | undefined;
	country?: string | undefined;
};

const OUR_CITY_NAMES = ["zurich", "zuerich", "zurigo"];
const OUR_COUNTRY = "CH";
const OUR_CANTON = "ZH";
const OUR_POSTCODE = /^(?:ch-)?80\d{2}$/i;
const DISTRICT = /^kreis \d{1,2}$/;
const SWISS_POSTCODE = /^(?:ch-)?\d{4}(?:\s|$)|\s(?:ch-)?\d{4}$/;
const COUNTRY_LANGUAGES = ["en", "de", "fr", "it"];
const COUNTRY_NAMES = COUNTRY_LANGUAGES.map(
	(language) => new Intl.DisplayNames([language], { type: "region" })
);

/** Whether a text names J floor, or its address. */
export function mentionsJfloor(text: string): boolean {
	return text.search(OURS) !== -1;
}

/** A name for comparing place names: no accents, no case, no spaces at the ends. */
function nameKey(text: string): string {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a comparison of two names, not UI text
	return text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();
}

/** The names of a two-letter country code in English, German, French and Italian (CH: Switzerland, Schweiz, Suisse, Svizzera); a country written in full has none here. */
function countryNamesOf(country: string | undefined): string[] {
	if (country === undefined || !/^[a-z]{2}$/i.test(country)) return [];
	// oxlint-disable-next-line eslint/no-restricted-properties -- a country code for a lookup, not UI text
	const code = country.toUpperCase();
	return COUNTRY_NAMES.map((names) => names.of(code) ?? code);
}

/** The parts of a place's text between commas, as names to compare: without a postcode or a district ("Kreis 5"), and without the parts that were only that. */
function namesIn(text: string): string[] {
	return text
		.split(",")
		.map((part) => nameKey(part).replace(SWISS_POSTCODE, "").trim())
		.filter((name) => name !== "" && !DISTRICT.test(name));
}

/** Names that say no more than the area: our city and country, which a page may leave out of its fields, and the event's own. */
function areaNamesOf(fields: PlaceFields): Set<string> {
	const { city, region, postalCode, country } = fields;
	const names = [
		city,
		region,
		postalCode,
		country,
		...countryNamesOf(country),
		...countryNamesOf(OUR_COUNTRY),
		OUR_COUNTRY,
		OUR_CANTON,
	];
	return new Set([
		...OUR_CITY_NAMES,
		...names.flatMap((name) => (name === undefined ? [] : [nameKey(name)])),
		...names.flatMap((name) => (name === undefined ? [] : namesIn(name))),
	]);
}

/** Whether a place says no more than the area: the address is hidden. */
export function isOnlyTheArea(text: string, fields: PlaceFields = {}): boolean {
	const areaNames = areaNamesOf(fields);
	return namesIn(text).every((name) => areaNames.has(name));
}

/** Whether a city field names our city, in English, German, French or Italian, or is only a postcode of it. */
function isOurCity(city: string): boolean {
	if (OUR_POSTCODE.test(city)) return true;
	const [name = ""] = namesIn(city);
	return OUR_CITY_NAMES.includes(name);
}

/** Here when the venue or the street is ours; elsewhere when it is online, in another city, or has a venue or street that is more than the area; else hidden. */
export function placeOf(fields: PlaceFields): Place {
	const parts = [fields.venue, fields.street].filter(
		(part) => part !== undefined
	);
	if (mentionsJfloor(parts.join(" "))) return "here";
	if (fields.isOnline === true) return "elsewhere";
	if (fields.city !== undefined && !isOurCity(fields.city))
		return "elsewhere";
	return parts.some((part) => !isOnlyTheArea(part, fields))
		? "elsewhere"
		: "hidden";
}

/** Whether a place is J floor itself, with no more than its address: "the bar next to J floor" is not. */
export function isJfloor(place: string): boolean {
	const otherWords = nameKey(place.replaceAll(OURS, " "))
		.split(NOT_A_WORD)
		.filter((word) => word !== "" && !NUMBER.test(word));
	const areaNames = areaNamesOf({});
	return (
		mentionsJfloor(place) &&
		otherWords.every((word) => SMALL_WORDS.has(word) || areaNames.has(word))
	);
}
