// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownContent } from "./MarkdownContent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * 用户真实输入：GFM 的 autolink-literal 会把「网址 + 紧跟其后的中文」整段识别成一个链接，
 * 文字再长也是一个链接节点。胶囊样式是 `inline-flex` + 单行 `truncate`，这种情况下
 * 除第一行以外的内容全部被省略号吞掉。
 */
const URL_WITH_SENTENCE =
	"1.请你测试\nhttps://git.rongshantech.com是否可以正常使用gitlab，测试完成后记得清理临时数据";
const URL_HREF = "https://git.rongshantech.com是否可以正常使用gitlab，测试完成后记得清理临时数据";
const SENTENCE_TAIL = "测试完成后记得清理临时数据";

const labels = {
	copy: "复制",
	copied: "已复制",
	urlLink: { open: "在应用内打开", openAlternate: "在浏览器中打开", copy: "复制链接" },
} as const;

const hostProps = {
	theme: "dark",
	labels,
	getFileIconClass: () => "",
	onOpenFile: () => {},
} as const;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderMarkdown(text: string, wrapLinks?: boolean) {
	const onOpenUrl = vi.fn();
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(<MarkdownContent text={text} onOpenUrl={onOpenUrl} {...hostProps} {...(wrapLinks ? { wrapLinks } : {})} />);
	});
	const link = container.querySelector("a");
	if (!link) throw new Error("链接没有渲染出来");
	return { link, onOpenUrl };
}

describe("用户气泡里的网址排版", () => {
	it("网址不再被单行截断，整段 autolink 文字都显示得出来", () => {
		const { link } = renderMarkdown(URL_WITH_SENTENCE, true);
		expect(link.textContent).toContain(SENTENCE_TAIL);
		expect(link.querySelector(".truncate")).toBeNull();
		// inline-flex 的盒子不能跨行，换行只有显式改成行内盒才成立。
		expect(link.className).not.toContain("inline-flex");
	});

	it("行内排版后仍可点击打开，并保留右键菜单", () => {
		const { link, onOpenUrl } = renderMarkdown(URL_WITH_SENTENCE, true);
		act(() => link.click());
		// 宿主拿到的是百分号编码后的地址（既有行为，与本次排版无关）。
		expect(decodeURIComponent(String(onOpenUrl.mock.calls[0]?.[0]))).toBe(URL_HREF);

		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
		act(() => {
			link.dispatchEvent(event);
		});
		expect(event.defaultPrevented).toBe(true);
		expect(document.body.textContent).toContain("复制链接");
	});

	it("助手回复没有气泡底色，仍用单行胶囊徽标", () => {
		const { link } = renderMarkdown(URL_WITH_SENTENCE);
		expect(link.className).toContain("inline-flex");
		expect(link.querySelector(".truncate")?.textContent).toContain(SENTENCE_TAIL);
	});
});
