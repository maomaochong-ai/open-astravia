// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileLinkBadge } from "./FileLinkBadge";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const menuLabels = { open: "打开", reveal: "在文件管理器中显示" };

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderBadge(overrides: Partial<React.ComponentProps<typeof FileLinkBadge>> = {}) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<FileLinkBadge path="/repo/src/app.ts" className="file-link" onOpen={vi.fn()} {...overrides}>
				app.ts
			</FileLinkBadge>,
		);
	});
	return container;
}

describe("消息里的文件徽标", () => {
	it("左键在应用内预览", () => {
		const onOpen = vi.fn();
		const el = renderBadge({ onOpen });
		act(() => el.querySelector("button")?.click());
		expect(onOpen).toHaveBeenCalledWith("/repo/src/app.ts");
	});

	it("宿主不给 onReveal 时右键保持默认行为，不弹菜单", () => {
		const el = renderBadge();
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
		act(() => {
			el.querySelector("button")?.dispatchEvent(event);
		});
		expect(event.defaultPrevented).toBe(false);
		expect(document.querySelector("[role='menu']")).toBeNull();
	});

	it("给了 onReveal 时右键弹出「打开 / 在文件管理器中显示」", () => {
		const el = renderBadge({ menuLabels, onReveal: vi.fn() });
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
		act(() => {
			el.querySelector("button")?.dispatchEvent(event);
		});
		expect(event.defaultPrevented).toBe(true);
		expect(document.body.textContent).toContain("在文件管理器中显示");
	});
});
