import { onCleanup, onMount } from "solid-js";

import styles from "./HeroBackground.module.scss";

const POSTER = "/assets/hero/poster.webp";
const VIDEO = "/assets/hero/background.mp4";

function bindAutoplayingVideo(video: HTMLVideoElement) {
	const reduced = matchMedia("(prefers-reduced-motion: reduce)");
	const rect = video.parentElement!.getBoundingClientRect();
	let isVisible = rect.bottom > 0 && rect.top < window.innerHeight;
	let isDisposed = false;
	function shouldPause() {
		return reduced.matches || document.hidden || !isVisible || isDisposed;
	}
	function sync() {
		if (shouldPause()) {
			video.pause();
			return;
		}
		video.muted = true;
		if (!video.getAttribute("src")) video.src = VIDEO;
		void video
			.play()
			.then(() => {
				if (shouldPause()) video.pause();
			})
			.catch(() => {
				// Autoplay was refused: the poster stays visible.
			});
	}
	const observer =
		typeof IntersectionObserver === "undefined"
			? undefined
			: new IntersectionObserver((entries) => {
					isVisible = entries[0]?.isIntersecting ?? false;
					sync();
				});
	observer?.observe(video.parentElement!);
	document.addEventListener("visibilitychange", sync);
	reduced.addEventListener("change", sync);
	sync();
	return () => {
		isDisposed = true;
		video.pause();
		observer?.disconnect();
		document.removeEventListener("visibilitychange", sync);
		reduced.removeEventListener("change", sync);
	};
}
export function HeroBackground() {
	let video!: HTMLVideoElement;
	onMount(() => {
		onCleanup(bindAutoplayingVideo(video));
	});
	return (
		<div class={styles.background} data-hero-background aria-hidden="true">
			{/* oxlint-disable-next-line jos/responsive-img -- the poster is one 38 KB file, and the video shows the same one */}
			<img
				src={POSTER}
				alt=""
				width="1440"
				height="810"
				fetchpriority="high"
			/>
			<video
				ref={(element) => {
					video = element;
				}}
				loop
				muted
				playsinline
				preload="none"
				poster={POSTER}
			/>
			<div class={styles.overlay} />
		</div>
	);
}
