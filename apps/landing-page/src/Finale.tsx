import { onCleanup, onMount } from "solid-js";

import styles from "./Finale.module.scss";
import { Footer } from "./Footer.tsx";
import { Photo } from "./Photo.tsx";
import { mapPhoto } from "./photos.ts";
import { magnet } from "./scroll/magnet.ts";
import { revealOnScroll } from "./scroll/revealOnScroll.ts";
import { site } from "./site.ts";
import website from "./Website.module.scss";

/**
 * The last section and the footer as one screen: the invitation sits centred
 * over the photo, and when it comes into view the footer's parts arrive over
 * it. The page is drawn to rest on it.
 */
export function Finale() {
	let track!: HTMLDivElement;
	onMount(() => {
		onCleanup(revealOnScroll(track));
		onCleanup(magnet(track));
	});
	return (
		<div ref={track} class={styles.track}>
			<div class={styles.pin}>
				<section
					class={website.invitation}
					aria-labelledby="invitation-title"
				>
					<Photo
						class={website.invitationPhoto}
						photo={mapPhoto}
						sizes="max(100vw, 75vh)"
						alt=""
					/>
					<h2 id="invitation-title">
						This is J floor.
						<br />
						Come and join us.
					</h2>
					<div class={website.actions}>
						<a class={website.primary} href={site.apply}>
							Apply
						</a>
						<a href={`mailto:${site.email}`}>Contact us</a>
					</div>
				</section>
				<div class={styles.footerLayer}>
					<Footer />
				</div>
			</div>
		</div>
	);
}
