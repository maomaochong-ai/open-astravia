import type { ReactNode } from "react";

export interface SkillMarkdownProps {
	source: string;
	className?: string;
}

const HTTP_URL_PATTERN = /^https?:\/\/[^\s)]+$/i;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
	const nodes: ReactNode[] = [];
	let cursor = 0;
	let seq = 0;
	const pushText = (value: string) => {
		if (!value) return;
		nodes.push(value);
	};
	while (cursor < text.length) {
		const rest = text.slice(cursor);
		const codeMatch = /^`([^`]+)`/.exec(rest);
		if (codeMatch) {
			nodes.push(<code key={`${keyPrefix}-code-${seq++}`}>{codeMatch[1]}</code>);
			cursor += codeMatch[0].length;
			continue;
		}
		const boldMatch = /^\*\*([^*]+)\*\*/.exec(rest);
		if (boldMatch) {
			nodes.push(
				<strong key={`${keyPrefix}-bold-${seq++}`}>
					{renderInline(boldMatch[1] ?? "", `${keyPrefix}-bold-${seq}`)}
				</strong>,
			);
			cursor += boldMatch[0].length;
			continue;
		}
		const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)/.exec(rest);
		if (linkMatch) {
			const label = linkMatch[1] ?? "";
			const url = (linkMatch[2] ?? "").trim();
			if (HTTP_URL_PATTERN.test(url)) {
				nodes.push(
					<a
						key={`${keyPrefix}-link-${seq++}`}
						href={url}
						target="_blank"
						rel="noopener noreferrer"
					>
						{renderInline(label, `${keyPrefix}-link-${seq}`)}
					</a>,
				);
			} else {
				pushText(linkMatch[0]);
			}
			cursor += linkMatch[0].length;
			continue;
		}
		// consume next plain character until a special marker begins
		let next = cursor + 1;
		while (next < text.length) {
			const ch = text[next];
			if (ch === "`" || ch === "*" || ch === "[") break;
			next += 1;
		}
		pushText(text.slice(cursor, next));
		cursor = next;
	}
	return nodes;
}

interface ParsedListItem {
	ordered: boolean;
	content: string;
	children: ParsedListItem[];
}

function parseListBlock(lines: string[], startIndex: number): { node: ReactNode; nextIndex: number } {
	const items: ParsedListItem[] = [];
	let index = startIndex;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		if (!line.trim()) break;
		const unordered = /^(\s*)[-*]\s+(.*)$/.exec(line);
		const ordered = /^(\s*)\d+\.\s+(.*)$/.exec(line);
		const match = unordered ?? ordered;
		if (!match) break;
		const indent = (match[1] ?? "").replace(/\t/g, "  ").length;
		const content = match[2] ?? "";
		const parsed: ParsedListItem = { ordered: Boolean(ordered), content, children: [] };
		if (indent >= 2 && items.length > 0) {
			items[items.length - 1]!.children.push(parsed);
		} else {
			items.push(parsed);
		}
		index += 1;
	}
	const renderItems = (list: ParsedListItem[], keyPrefix: string): ReactNode => {
		const ordered = list[0]?.ordered ?? false;
		const children = list.map((item, itemIndex) => (
			<li key={`${keyPrefix}-${itemIndex}`}>
				{renderInline(item.content, `${keyPrefix}-${itemIndex}`)}
				{item.children.length > 0 ? renderItems(item.children, `${keyPrefix}-${itemIndex}-child`) : null}
			</li>
		));
		return ordered ? (
			<ol key={keyPrefix}>{children}</ol>
		) : (
			<ul key={keyPrefix}>{children}</ul>
		);
	};
	return { node: renderItems(items, `list-${startIndex}`), nextIndex: index };
}

function isBlockStart(line: string): boolean {
	return (
		/^#{1,3}\s+/.test(line) ||
		/^```/.test(line.trim()) ||
		/^\s*[-*]\s+/.test(line) ||
		/^\s*\d+\.\s+/.test(line)
	);
}

function renderBlocks(source: string): ReactNode[] {
	const lines = source.replace(/\r\n?/g, "\n").split("\n");
	const blocks: ReactNode[] = [];
	let index = 0;
	let key = 0;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		if (!line.trim()) {
			index += 1;
			continue;
		}
		if (line.trim().startsWith("```")) {
			index += 1;
			const codeLines: string[] = [];
			while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
				codeLines.push(lines[index] ?? "");
				index += 1;
			}
			if (index < lines.length) index += 1;
			blocks.push(
				<pre key={`code-${key++}`}>
					<code>{codeLines.join("\n")}</code>
				</pre>,
			);
			continue;
		}
		const heading = /^(#{1,3})\s+(.*)$/.exec(line);
		if (heading) {
			const level = (heading[1] ?? "#").length;
			const content = renderInline(heading[2] ?? "", `heading-${key}`);
			const headingKey = `heading-${key++}`;
			if (level === 1) blocks.push(<h3 key={headingKey}>{content}</h3>);
			else if (level === 2) blocks.push(<h4 key={headingKey}>{content}</h4>);
			else blocks.push(<h5 key={headingKey}>{content}</h5>);
			index += 1;
			continue;
		}
		const listMatch = /^(\s*)([-*]|\d+\.)\s+/.exec(line);
		if (listMatch) {
			const parsed = parseListBlock(lines, index);
			blocks.push(parsed.node);
			index = parsed.nextIndex;
			continue;
		}
		const paragraphLines: string[] = [];
		while (index < lines.length && (lines[index] ?? "").trim() && !isBlockStart(lines[index] ?? "")) {
			paragraphLines.push((lines[index] ?? "").trim());
			index += 1;
		}
		if (paragraphLines.length > 0) {
			blocks.push(<p key={`p-${key++}`}>{renderInline(paragraphLines.join(" "), `p-${key}`)}</p>);
		} else {
			index += 1;
		}
	}
	return blocks;
}

export function SkillMarkdown({ source, className }: SkillMarkdownProps) {
	return (
		<div className={className ? `otv-skills-markdown ${className}` : "otv-skills-markdown"}>
			{renderBlocks(source)}
		</div>
	);
}
