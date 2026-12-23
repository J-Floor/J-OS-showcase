import type { AstNode, RuleContext } from "./jos-plugin.ts";

type JsxAttributeNode = AstNode & {
	name?: AstNode & { name?: unknown };
	value?: (AstNode & { value?: unknown }) | null;
};

type JsxOpeningNode = AstNode & {
	name: AstNode & { name?: unknown };
	attributes: JsxAttributeNode[];
};

type JsxElementNode = AstNode & { openingElement: JsxOpeningNode };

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

function isInPicture(element: JsxOpeningNode): boolean {
	const outer = element.parent?.parent;
	return (
		outer?.type === "JSXElement" &&
		(outer as JsxElementNode).openingElement.name.name === "picture"
	);
}

/** The `responsive-img` rule, described in jos-plugin.ts. */
export const responsiveImg = {
	meta: {
		type: "problem",
		messages: {
			picture:
				"Put this <img> in a <picture> with a srcset, so a phone does not load the desktop file.",
			loading:
				'Say when this <img> loads: loading="lazy", or "eager" when it is on the first screen.',
		},
	},
	create(context: RuleContext) {
		return {
			JSXOpeningElement(node: AstNode) {
				const element = node as JsxOpeningNode;
				if (element.name.name !== "img" || isSvg(element)) return;
				if (!isInPicture(element))
					context.report({ node, messageId: "picture", data: {} });
				else if (attributeOf(element, "loading") === undefined)
					context.report({ node, messageId: "loading", data: {} });
			},
		};
	},
};
