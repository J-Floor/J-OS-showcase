import { For, onCleanup, onMount, Show } from "solid-js";

import type { HouseEvent } from "./content.ts";
import { Footer } from "./Footer.tsx";
import { revealHeaderOnScroll } from "./headerReveal.ts";
import { Home } from "./Home.tsx";
import { MobileMenu, type NavLink } from "./MobileMenu.tsx";
import { MobileOptions } from "./mobileOptions/MobileOptions.tsx";
import { enhanceEntrances } from "./motion.ts";
import { site } from "./site.ts";
import { enhanceSmoothScroll } from "./smoothScroll.ts";
import styles from "./Website.module.scss";
import { redirectHomeAfterLoad } from "./windowRedirect.ts";
const navLinks = [
	{ href: "/#mission", label: "Mission" },
	{ href: "/#events", label: "Events" },
	{ href: site.contact, label: "Contact" },
] as const satisfies readonly NavLink[];
function Header(props: { isHome: boolean }) {
	let header!: HTMLElement;
	onMount(() => {
		if (props.isHome) onCleanup(revealHeaderOnScroll(header));
	});
	return (
		<header
			ref={(element) => {
				header = element;
			}}
			class={styles.header}
			data-site-header
			data-home-header={props.isHome ? "" : undefined}
		>
			<a class={styles.logo} href="/" aria-label="J floor homepage">
				<img
					src="/assets/logos/j-floor-wordmark.svg"
					alt="J floor"
					width="128"
					height="40"
				/>
			</a>
			<nav aria-label="Main navigation">
				<For each={navLinks}>
					{(link) => <a href={link.href}>{link.label}</a>}
				</For>
				<a class={styles.primary} href={site.apply}>
					Apply
				</a>
			</nav>
			<MobileMenu links={navLinks} apply={site.apply} />
		</header>
	);
}
function Contact() {
	return (
		<section class={styles.innerPage}>
			<p class={styles.label}>Contact</p>
			<h1>
				Let’s start
				<br />a conversation.
			</h1>
			<p class={styles.intro}>
				A question about the community, an event, or supporting what’s
				next for Zurich? We’d like to hear from you.
			</p>
			<a class={styles.contactLink} href={`mailto:${site.email}`}>
				{site.email} ↗
			</a>
			<div class={styles.actions}>
				<a class={styles.primary} href={site.apply}>
					Apply ↗
				</a>
				<a href={site.linkedin}>Find us on LinkedIn ↗</a>
			</div>
		</section>
	);
}
function Window() {
	onMount(() => {
		onCleanup(redirectHomeAfterLoad());
	});
	return (
		<section class={styles.innerPage}>
			<noscript>
				<a class={styles.primary} href="/">
					Go to J floor
				</a>
			</noscript>
		</section>
	);
}
function NotFound() {
	return (
		<section class={styles.innerPage}>
			<p class={styles.label}>404 · Page not found</p>
			<h1>
				A different
				<br />
				way home.
			</h1>
			<p>This page isn’t here. The community is.</p>
			<a class={styles.primary} href="/">
				Back to J floor
			</a>
		</section>
	);
}
export function App(props: {
	path: string;
	now: number;
	events: HouseEvent[];
}) {
	let root!: HTMLDivElement;
	onMount(() => {
		onCleanup(enhanceEntrances(root));
		onCleanup(enhanceSmoothScroll(root));
	});
	return (
		<div
			ref={(element) => {
				root = element;
			}}
			class={styles.website}
			data-site-root
		>
			<a
				class={styles.skip}
				onClick={(event) => {
					const intro =
						document.querySelector<HTMLElement>("[data-enhanced]");
					if (props.path !== "/" || !intro) return;
					event.preventDefault();
					intro.dispatchEvent(new Event("intro-skip"));
					document
						.getElementById("home-content")
						?.focus({ preventScroll: true });
				}}
				href={props.path === "/" ? "#home-content" : "#main"}
			>
				Skip to content
			</a>
			<Header isHome={props.path === "/"} />
			<main id="main" tabIndex={-1}>
				<Show
					when={props.path === "/"}
					fallback={
						<Show
							when={props.path === "/contact"}
							fallback={
								<Show
									when={props.path === "/window"}
									fallback={<NotFound />}
								>
									<Window />
								</Show>
							}
						>
							<Contact />
						</Show>
					}
				>
					<Home now={props.now} events={props.events} />
				</Show>
			</main>
			<Show when={props.path !== "/"}>
				<Footer />
			</Show>
			<Show when={props.path === "/"}>
				<MobileOptions />
			</Show>
		</div>
	);
}
