import { connectorTokenText } from "@shared/lib/input-tokens";
import { DecoratorNode, type LexicalNode, type NodeKey, type SerializedLexicalNode, type Spread } from "lexical";
import { TokenChip } from "./TokenChip";

export type SerializedConnectorTokenNode = Spread<
	{ name: string; tool?: string; label: string; iconUrl?: string },
	SerializedLexicalNode
>;

/**
 * 行内 MCP 引用，序列化为 `@mcp:服务名`；指定工具时为 `@mcp:服务名/工具名`。
 *
 * 与 skill 一样是软引用：宿主不做任何工具门控，只是把「用哪个连接器」写进文本，
 * 由模型自行决定是否调用该 MCP 的工具。
 */
export class ConnectorTokenNode extends DecoratorNode<JSX.Element> {
	__name: string;
	__tool?: string;
	/** 展示名（本地化后的 displayName）；序列化仍用 mcp.json 里的真实 name。 */
	__label: string;
	__iconUrl?: string;

	static getType(): string {
		return "connector-token";
	}

	static clone(node: ConnectorTokenNode): ConnectorTokenNode {
		return new ConnectorTokenNode(node.__name, node.__label, node.__iconUrl, node.__tool, node.__key);
	}

	constructor(name: string, label: string, iconUrl?: string, tool?: string, key?: NodeKey) {
		super(key);
		this.__name = name;
		this.__tool = tool;
		this.__label = label;
		this.__iconUrl = iconUrl;
	}

	createDOM(): HTMLElement {
		const span = document.createElement("span");
		span.className = "align-middle";
		return span;
	}

	updateDOM(): false {
		return false;
	}

	isInline(): true {
		return true;
	}

	/** 见 SkillTokenNode：keyboard-selectable 会让方向键把光标吃掉。 */
	isKeyboardSelectable(): false {
		return false;
	}

	getTextContent(): string {
		return connectorTokenText(this.__name, this.__tool);
	}

	getName(): string {
		return this.__name;
	}

	getTool(): string | undefined {
		return this.__tool;
	}

	getLabel(): string {
		return this.__label;
	}

	getIconUrl(): string | undefined {
		return this.__iconUrl;
	}

	static importJSON(serialized: SerializedConnectorTokenNode): ConnectorTokenNode {
		return $createConnectorTokenNode(serialized.name, serialized.label, serialized.iconUrl, serialized.tool);
	}

	exportJSON(): SerializedConnectorTokenNode {
		return {
			...super.exportJSON(),
			name: this.__name,
			...(this.__tool ? { tool: this.__tool } : {}),
			label: this.__label,
			...(this.__iconUrl ? { iconUrl: this.__iconUrl } : {}),
		};
	}

	decorate(): JSX.Element {
		return (
			<TokenChip
				icon="icon-[solar--plug-circle-linear]"
				iconUrl={this.__iconUrl}
				label={this.__tool ? `${this.__label} · ${this.__tool}` : this.__label}
				title={this.__tool ? `${this.__name}/${this.__tool}` : this.__name}
			/>
		);
	}
}

export function $createConnectorTokenNode(
	name: string,
	label: string,
	iconUrl?: string,
	tool?: string,
): ConnectorTokenNode {
	return new ConnectorTokenNode(name, label, iconUrl, tool);
}

export function $isConnectorTokenNode(node: LexicalNode | null | undefined): node is ConnectorTokenNode {
	return node instanceof ConnectorTokenNode;
}
