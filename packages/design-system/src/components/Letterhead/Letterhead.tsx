import { ark, type HTMLArkProps } from "@ark-ui/solid/factory";
import clsx from "clsx";
import type { JSX } from "solid-js";

import { Logo } from "../Logo/Logo.tsx";

import styles from "./Letterhead.module.scss";

/** The framed logo, then whatever parts sit beside it. The logo is drawn
 *  here, decorative (hidden from screen readers), and sized by the caller's
 *  `--letterhead-logo-size` on this element. */
export type LetterheadRootProps = Omit<HTMLArkProps<"div">, "asChild">;
/** A `p` by default; `asChild` gives it another element, such as an `h1`. */
export type LetterheadTitleProps = HTMLArkProps<"p">;
/** An optional part on the title's line, at the far end (a date, a badge). */
export type LetterheadAsideProps = HTMLArkProps<"span">;

/** One Letterhead part: `Element` with the caller's props, its own class
 *  merged with theirs, and `data-scope="letterhead"` + `data-part` to find it by. */
function part<Props extends { class?: string | undefined }>(
	Element: (props: Props) => JSX.Element,
	name: string,
	className: string
) {
	return function LetterheadPart(props: Props): JSX.Element {
		return (
			<Element
				{...props}
				class={clsx(className, props.class)}
				data-scope="letterhead"
				data-part={name}
			/>
		);
	};
}

const RootPart = part(ark.div, "root", styles.root);
const TitlePart = part(ark.p, "title", styles.title);
const AsidePart = part(ark.span, "aside", styles.aside);

function LetterheadRoot(props: LetterheadRootProps): JSX.Element {
	return (
		<RootPart {...props}>
			<Logo class={styles.logo} />
			{props.children}
		</RootPart>
	);
}

function LetterheadTitle(props: LetterheadTitleProps): JSX.Element {
	return <TitlePart {...props} />;
}

function LetterheadAside(props: LetterheadAsideProps): JSX.Element {
	return <AsidePart {...props} />;
}

/** The framed logo with a title beside it. The title's capitals sit level
 *  with the top of the J in the logo. */
export const Letterhead = {
	Root: LetterheadRoot,
	Title: LetterheadTitle,
	Aside: LetterheadAside,
};
