// J floor's postal address. It lives in this one package so that a move of J floor
// is one edit: every place that shows the address or finds it in text reads it from here.
export const ADDRESS = {
	street: "Josefstrasse 206",
	postalCode: "8005",
	city: "Zürich",
	country: "Switzerland",
} as const;
