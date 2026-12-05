import { createSignal, For, onCleanup, onMount } from "solid-js";

import { PHONE_QUERY } from "./breakpoints.ts";
import styles from "./MobileMenu.module.scss";

export type NavLink = { href: string; label: string };

function closeDialog(dialog: HTMLDialogElement) {
	delete dialog.dataset.closing;
	if (dialog.open) dialog.close();
}

/**
 * Animates while the dialog is still open: not every browser can transition a
 * dialog that has already closed.
 */
function dismissDialog(dialog: HTMLDialogElement) {
	if (!dialog.open || dialog.dataset.closing !== undefined) return;
	dialog.dataset.closing = "";
	// jsdom has no getAnimations.
	const animations = "getAnimations" in dialog ? dialog.getAnimations() : [];
	if (!animations.length) {
		closeDialog(dialog);
		return;
	}
	void Promise.allSettled(
		animations.map((animation) => animation.finished)
	).then(() => {
		// A link or a viewport change may have closed it already.
		if (dialog.dataset.closing !== undefined) closeDialog(dialog);
	});
}

export function MobileMenu(props: {
	links: readonly NavLink[];
	apply: string;
}) {
	let dialog!: HTMLDialogElement;
	const [isOpen, setOpen] = createSignal(false);
	function close() {
		closeDialog(dialog);
	}
	function dismiss() {
		dismissDialog(dialog);
	}
	onMount(() => {
		const phone = matchMedia(PHONE_QUERY);
		function viewport() {
			if (!phone.matches) close();
		}
		phone.addEventListener("change", viewport);
		window.addEventListener("pageshow", close);
		onCleanup(() => {
			phone.removeEventListener("change", viewport);
			window.removeEventListener("pageshow", close);
		});
	});
	return (
		<>
			<button
				type="button"
				class={styles.trigger}
				aria-label="Open menu"
				aria-haspopup="dialog"
				aria-expanded={isOpen()}
				onClick={() => {
					dialog.showModal();
					setOpen(true);
				}}
			>
				<MenuLines />
			</button>
			<dialog
				ref={(element) => {
					dialog = element;
				}}
				class={styles.dialog}
				aria-label="Menu"
				onClose={() => setOpen(false)}
				onCancel={(event) => {
					event.preventDefault();
					dismiss();
				}}
			>
				<button
					type="button"
					class={styles.close}
					aria-label="Close menu"
					onClick={dismiss}
				>
					<MenuLines />
				</button>
				<MenuEntries
					links={props.links}
					apply={props.apply}
					onChoose={close}
				/>
			</dialog>
		</>
	);
}

function MenuEntries(props: {
	links: readonly NavLink[];
	apply: string;
	onChoose: () => void;
}) {
	return (
		<nav aria-label="Main navigation">
			<ul class={styles.list} role="list">
				<For each={props.links}>
					{(link, index) => (
						<li style={{ "--menu-index": index() }}>
							<a
								href={link.href}
								onClick={() => {
									props.onChoose();
								}}
							>
								{link.label}
							</a>
						</li>
					)}
				</For>
				<li style={{ "--menu-index": props.links.length }}>
					<a
						class={styles.apply}
						href={props.apply}
						onClick={() => {
							props.onChoose();
						}}
					>
						Apply for membership <span aria-hidden="true">↗</span>
					</a>
				</li>
			</ul>
		</nav>
	);
}

function MenuLines() {
	return (
		<span class={styles.lines} aria-hidden="true">
			<span />
			<span />
		</span>
	);
}
