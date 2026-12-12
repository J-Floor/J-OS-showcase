import { useNavigate } from "@solidjs/router";
import type { JSX, ParentProps } from "solid-js";

import { useCan } from "../../lib/ability.tsx";
import { descriptorForLink } from "../../shared/entity/entityDescriptor.ts";
import { warmPeek } from "../../shared/entity/lazyPeek.tsx";
import { useOpenEntity } from "../../shared/entity/openEntity.ts";
import {
	type OpenLink,
	OpenLinkContext,
} from "../../shared/entity/openLink.tsx";

import { entityDescriptors } from "./entityDescriptors.ts";

/** Provides the app's link opener: a record the viewer may peek at opens as
 *  a peek (or its page's own sheet, on that page); anything else navigates. */
export function OpenLinkProvider(props: ParentProps): JSX.Element {
	const navigate = useNavigate();
	const openEntity = useOpenEntity();
	const can = useCan();
	// Preloading is idempotent, but rows re-warm as they show: one call per kind.
	const warmed = new Set<string>();
	function peekable(href: string) {
		const link = descriptorForLink(href, entityDescriptors);
		return link && can.I.open(link.desc) ? link : undefined;
	}
	const opener: OpenLink = {
		open(href, options) {
			const link = peekable(href);
			if (link) {
				openEntity(link.desc, link.slug);
				return;
			}
			options?.beforeNavigate?.();
			navigate(href);
		},
		warm(href) {
			const link = peekable(href);
			if (!link || warmed.has(link.desc.key)) return;
			warmed.add(link.desc.key);
			warmPeek(link.desc);
		},
	};
	return (
		<OpenLinkContext.Provider value={opener}>
			{props.children}
		</OpenLinkContext.Provider>
	);
}
