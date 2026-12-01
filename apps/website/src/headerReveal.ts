import { PHONE_QUERY } from "./breakpoints.ts";

/** The homepage navbar reveals once and stays available after scrolling back up. Phones always show it. */
export function revealHeaderOnScroll(header: HTMLElement) {
	const phone = matchMedia(PHONE_QUERY);
	function sync() {
		const isHidden = !phone.matches && !header.dataset.revealed;
		header.inert = isHidden;
		if (isHidden) header.setAttribute("aria-hidden", "true");
		else header.removeAttribute("aria-hidden");
	}
	function reveal() {
		header.dataset.revealed = "true";
		sync();
	}
	function scroll() {
		if (window.scrollY > 0) reveal();
	}
	if (window.scrollY > 0 || location.hash) reveal();
	else sync();
	phone.addEventListener("change", sync);
	window.addEventListener("scroll", scroll, { passive: true });
	document.addEventListener("intro-skip", reveal, true);
	return () => {
		phone.removeEventListener("change", sync);
		window.removeEventListener("scroll", scroll);
		document.removeEventListener("intro-skip", reveal, true);
		header.inert = false;
		header.removeAttribute("aria-hidden");
	};
}
