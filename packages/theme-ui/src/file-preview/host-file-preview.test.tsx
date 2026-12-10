// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilePreview, HostFilePreviewProvider } from "./host-file-preview";

/**
 * 插件内嵌预览的两种状态：宿主注入渲染器时交由宿主（与文件面板同一套分派），
 * 未注入时只显示文件名——测试与旧宿主都不能因此抛错。
 *
 * 这里用 react-dom/client 直接挂载（与 theme-ui 其它用例一致），不为一条测试引入
 * testing-library 这个依赖。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	container.remove();
});

describe("FilePreview", () => {
	it("宿主注入渲染器时把文件名、字节与类名原样交过去", () => {
		act(() => {
			root.render(
				<HostFilePreviewProvider
					renderer={({ name, data, className }) => (
						<div data-testid="host-renderer" className={className}>
							{name}:{(data as Uint8Array).byteLength}
						</div>
					)}
				>
					<FilePreview name="report.docx" data={new Uint8Array([1, 2, 3])} className="h-40" />
				</HostFilePreviewProvider>,
			);
		});

		const rendered = document.querySelector<HTMLElement>('[data-testid="host-renderer"]');
		expect(rendered?.textContent).toBe("report.docx:3");
		expect(rendered?.className).toBe("h-40");
	});

	it("未接入渲染器时只显示文件名，不抛错", () => {
		act(() => {
			root.render(<FilePreview name="photo.png" data={new Uint8Array([9])} />);
		});

		expect(container.textContent).toBe("photo.png");
	});
});
