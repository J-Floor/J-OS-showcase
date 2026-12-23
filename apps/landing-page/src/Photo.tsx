import styles from "./Photo.module.scss";
import type { PhotoFile } from "./photos.ts";

/**
 * A community photo in the smallest file that fills its box: AVIF where the
 * browser reads it, WebP elsewhere. `sizes` is the width to load for: the
 * drawn width of the whole photo, including what `object-fit: cover` crops.
 */
export function Photo(props: {
	photo: PhotoFile;
	sizes: string;
	alt: string;
	class?: string | undefined;
	loading?: "lazy" | "eager";
	fetchpriority?: "low" | "auto";
}) {
	return (
		<picture class={styles.picture}>
			<source
				type="image/avif"
				srcset={props.photo.picture.sources.avif}
				sizes={props.sizes}
			/>
			{/* oxlint-disable-next-line jos/responsive-media -- the one place that draws photos, from the sizes the build made */}
			<img
				class={props.class}
				alt={props.alt}
				width={props.photo.picture.img.w}
				height={props.photo.picture.img.h}
				loading={props.loading ?? "lazy"}
				fetchpriority={props.fetchpriority ?? "auto"}
				decoding="async"
				sizes={props.sizes}
				srcset={props.photo.picture.sources.webp}
				src={props.photo.picture.img.src}
			/>
		</picture>
	);
}
