import type { AstNode, RuleContext } from "./jos-plugin.ts";

type JsxAttributeNode = AstNode & {
	name?: AstNode & { name?: unknown };
	value?: (AstNode & { value?: unknown }) | null;
};

type JsxOpeningNode = AstNode & {
	name: AstNode & { name?: unknown };
	attributes: JsxAttributeNode[];
};

function attributeOf(
	element: JsxOpeningNode,
	name: string
): JsxAttributeNode | undefined {
	return element.attributes.find(
		(attribute) => attribute.name?.name === name
	);
}

function isSvg(element: JsxOpeningNode): boolean {
	const source = attributeOf(element, "src")?.value?.value;
	return typeof source === "string" && source.endsWith(".svg");
}

/** The `responsive-media` rule, described in jos-plugin.ts. */
export const responsiveMedia = {
	meta: {
		type: "problem",
		messages: {
			img: "Show this image with the Photo component, which gives each screen a file of its size. A raw <img> sends every screen the same file.",
			video: "Play this video with the LoopingVideo component, which gives each screen a file of its size. A raw <video> sends every screen the same file.",
		},
	},
	create(context: RuleContext) {
		return {
			JSXOpeningElement(node: AstNode) {
				const element = node as JsxOpeningNode;
				const { name } = element.name;
				if (name === "video" || (name === "img" && !isSvg(element)))
					context.report({ node, messageId: name, data: {} });
			},
		};
	},
};
