import { onCleanup, onMount } from "solid-js";

import { PHONE_QUERY } from "./breakpoints.ts";

const AV1 = 'video/mp4; codecs="av01.0.08M.08"';

/** The file for this screen, in AV1 where the browser plays it and H.264 elsewhere. */
function urlFor(video: HTMLVideoElement, files: VideoFiles) {
	const size = matchMedia(PHONE_QUERY).matches ? "phone" : "wide";
	const codec = video.canPlayType(AV1) === "probably" ? "av1" : "h264";
	return files[size][codec];
}

function bindAutoplayingVideo(video: HTMLVideoElement, files: VideoFiles) {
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
		if (!video.getAttribute("src")) video.src = urlFor(video, files);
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

/**
 * A silent video that loops while it is on screen, over its poster. Nothing
 * loads with reduced motion. `files` comes from a `?video` import, so each
 * screen gets the size and codec the build made for it.
 */
export function LoopingVideo(props: { files: VideoFiles; poster: string }) {
	let video!: HTMLVideoElement;
	onMount(() => {
		onCleanup(bindAutoplayingVideo(video, props.files));
	});
	return (
		// oxlint-disable-next-line jos/responsive-media -- the one place that plays videos, from the files the build made
		<video
			ref={video}
			loop
			muted
			playsinline
			preload="none"
			poster={props.poster}
		/>
	);
}
