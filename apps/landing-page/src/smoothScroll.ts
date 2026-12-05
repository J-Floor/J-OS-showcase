// Smooth scrolling waits for the page to settle: the intro changes the layout
// after hydration and again when fonts load, so a fresh visit to a section
// link has to jump there instantly.
export function enhanceSmoothScroll(root: HTMLElement) {
	let isDisposed = false;
	function enable() {
		if (!isDisposed) root.dataset.smoothScroll = "";
	}
	function settle() {
		if (typeof document.fonts === "undefined") enable();
		else void document.fonts.ready.then(enable);
	}
	if (document.readyState === "complete") settle();
	else addEventListener("load", settle, { once: true });
	return () => {
		isDisposed = true;
		removeEventListener("load", settle);
	};
}
