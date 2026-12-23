import { hashesOfPeople, type NamedPerson } from "./privateNames.ts";
import { tokenAccess } from "./secret.ts";

export const MIRROR_NAMES_PATH = "/mirror/names";

type MirrorNamesDeps = {
	token: string | undefined;
	people: () => Promise<NamedPerson[]>;
};

/** Everyone's names and emails as hashes, one per line, for a caller with the
 *  token. The names themselves never leave the server. */
export async function mirrorNamesResponse(
	request: Request,
	{ token, people }: MirrorNamesDeps
): Promise<Response> {
	const access = await tokenAccess(
		request.headers.get("authorization"),
		token
	);
	if (access === "not found") return new Response(null, { status: 404 });
	if (access === "unauthorized") return new Response(null, { status: 401 });
	const hashes = await hashesOfPeople(await people());
	return new Response(`${hashes.join("\n")}\n`, {
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}
