import { activeSessionCwdAtom, useOpenFilePreview } from "@shared/hooks/useOpenFilePreview";
import { pathTokenText } from "@shared/lib/input-tokens";
import { pathBasename } from "@shared/lib/utils";
import { useAtomValue } from "jotai";
import { DecoratorNode, type LexicalNode, type NodeKey, type SerializedLexicalNode, type Spread } from "lexical";
import { TokenChip } from "./TokenChip";

export type SerializedFileTokenNode = Spread<
	{ path: string; isDirectory: boolean },
	SerializedLexicalNode
>;

/** 点开的效果与消息里的文件徽标一致：项目内进活动面板，其余全屏预览。 */
function FileTokenView({ path, isDirectory }: { path: string; isDirectory: boolean }): JSX.Element {
	const cwd = useAtomValue(activeSessionCwdAtom);
	const openFile = useOpenFilePreview(cwd, cwd);
	return (
		<TokenChip
			asButton
			icon={isDirectory ? "icon-[solar--folder-linear]" : "icon-[solar--file-linear]"}
			label={pathBasename(path)}
			title={path}
			onClick={() => openFile(path)}
		/>
	);
}

/** 行内文件 / 目录引用，序列化为 `@<绝对路径>`。 */
export class FileTokenNode extends DecoratorNode<JSX.Element> {
	__path: string;
	__isDirectory: boolean;

	static getType(): string {
		return "file-token";
	}

	static clone(node: FileTokenNode): FileTokenNode {
		return new FileTokenNode(node.__path, node.__isDirectory, node.__key);
	}

	constructor(path: string, isDirectory: boolean, key?: NodeKey) {
		super(key);
		this.__path = path;
		this.__isDirectory = isDirectory;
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
		return pathTokenText(this.__path);
	}

	getPath(): string {
		return this.__path;
	}

	isDirectory(): boolean {
		return this.__isDirectory;
	}

	static importJSON(serialized: SerializedFileTokenNode): FileTokenNode {
		return $createFileTokenNode(serialized.path, serialized.isDirectory);
	}

	exportJSON(): SerializedFileTokenNode {
		return {
			...super.exportJSON(),
			path: this.__path,
			isDirectory: this.__isDirectory,
		};
	}

	decorate(): JSX.Element {
		return <FileTokenView path={this.__path} isDirectory={this.__isDirectory} />;
	}
}

export function $createFileTokenNode(path: string, isDirectory = false): FileTokenNode {
	return new FileTokenNode(path, isDirectory);
}

export function $isFileTokenNode(node: LexicalNode | null | undefined): node is FileTokenNode {
	return node instanceof FileTokenNode;
}
