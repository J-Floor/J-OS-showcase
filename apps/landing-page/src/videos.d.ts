/** The URLs of one video, made by the build (scripts/videos/plugin.ts). */
type VideoFiles = Record<"phone" | "wide", Record<"av1" | "h264", string>>;

declare module "*.mp4?video" {
	const files: VideoFiles;
	export default files;
}
