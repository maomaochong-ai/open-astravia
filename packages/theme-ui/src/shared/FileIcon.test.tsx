// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { JSX } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { FileIcon, FileIconThemeProvider } from "../plugin-ui";
import { getFileIcon } from "./fileIcons";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function iconClass(node: JSX.Element): string {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	act(() => root.render(node));
	const className = (host.firstElementChild as HTMLElement).className;
	act(() => root.unmount());
	return className;
}

afterEach(() => document.body.replaceChildren());

describe("FileIcon", () => {
	it("shows the file panel's icon for a document named by its repository path", () => {
		const className = iconClass(<FileIcon name="4 验收类文档/1 项目初步验收报告.docx" className="h-4 w-4" />);

		expect(className).toContain(getFileIcon("1 项目初步验收报告.docx", false));
		expect(className).toContain("h-4 w-4");
	});

	it("tells documents, sheets and folders apart", () => {
		expect(iconClass(<FileIcon name="报告.docx" />)).not.toBe(iconClass(<FileIcon name="清单.xlsx" />));
		expect(iconClass(<FileIcon name="src" directory />)).toContain(getFileIcon("src", true));
	});

	it("follows the icon theme provided around it", () => {
		const className = iconClass(
			<FileIconThemeProvider themeId="tabler">
				<FileIcon name="index.ts" />
			</FileIconThemeProvider>,
		);
		expect(className).toContain("icon-[tabler--file-type-ts]");
	});
});
