export {};

declare module "solid-js" {
	namespace JSX {
		interface Directives {
			// solid-dnd directive bindings — suppresses TS6133 and TS2322 for use:draggable / use:droppable
			// oxlint-disable-next-line typescript/no-explicit-any -- solid-dnd directive accepts any binding value
			draggable: any;
			// oxlint-disable-next-line typescript/no-explicit-any -- solid-dnd directive accepts any binding value
			droppable: any;
		}
	}
}
