import { describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, string>) => (params ? `${key}:${Object.values(params).join(",")}` : key),
		locale: "zh",
	}),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fallbackPreviewBackground } from "../src/gallery/card-backdrop";
import { GalleryCard } from "../src/gallery/GalleryCard";
import type { GalleryCard as GalleryCardData } from "../src/gallery/gallery-store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function card(overrides: Partial<GalleryCardData> = {}): GalleryCardData {
	const design = { vetdPath: "/w/alpha/alpha.astd", name: "Alpha", modifiedAt: 0 };
	return {
		cwd: "/w/alpha",
		name: "alpha",
		designs: [design],
		cover: design,
		modifiedAt: 0,
		coverDataUrl: null,
		accent: null,
		running: false,
		...overrides,
	};
}

let host: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode): void {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	act(() => root.render(node));
}

describe("GalleryCard", () => {
	it("卡片无背景，预览区四边圆角", () => {
		render(<GalleryCard card={card()} onOpen={() => {}} onContextMenu={() => {}} />);
		const button = host.querySelector("button") as HTMLElement;
		expect(button.className).not.toContain("bg-card");
		// 插件无 preflight：卡片按钮必须自己清掉原生外观，否则 Windows 上封面外会多一圈系统边框。
		expect(button.className).toContain("appearance-none");
		expect(button.className).toContain("border-0");
		expect(button.className).toContain("bg-transparent");
		const preview = button.firstElementChild as HTMLElement;
		expect(preview.className).toContain("rounded-xl");
		expect(preview.className).toContain("aspect-[16/10]");
	});

	it("标题与时间同一行，时间在右侧", () => {
		render(
			<GalleryCard
				card={card({ designs: [card().cover, { ...card().cover, vetdPath: "/w/alpha/beta.astd" }], modifiedAt: 0 })}
				onOpen={() => {}}
				onContextMenu={() => {}}
			/>,
		);
		const row = host.querySelector("button")?.lastElementChild as HTMLElement;
		expect(row.className).toContain("flex");
		expect(row.children[0].textContent).toBe("alpha");
		expect(row.children[1].textContent).toBe("gallery.card.designCount:2");
		// 时间单独放在同行最右侧。
		const time = row.lastElementChild as HTMLElement;
		expect(time.textContent).toBe("gallery.card.justNow");
		expect(time.className).toContain("ml-auto");
	});

	it("没有预览图时使用多色硬边离散渐变背景", () => {
		render(<GalleryCard card={card()} onOpen={() => {}} onContextMenu={() => {}} />);
		const preview = host.querySelector("button")?.firstElementChild?.firstElementChild as HTMLElement;
		expect(preview.style.backgroundImage).toContain("linear-gradient");
		expect(preview.style.backgroundColor).toBe("");
		// 占位卡面不写设计名或路径，避免把路径样式的文字露在卡片中间。
		expect(preview.textContent?.trim() ?? "").toBe("");
	});

	it("占位渐变按项目稳定生成，并优先使用主题主色", () => {
		const first = fallbackPreviewBackground("alpha");
		expect(fallbackPreviewBackground("alpha")).toBe(first);
		expect(first).toMatch(/^linear-gradient\(135deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} 25%/);
		// 四段硬切换：每个颜色出现两次（段起点与段终点），相邻段在 25% 处直接切换。
		expect(first.match(/#[0-9a-f]{6}/g)).toHaveLength(8);
		expect(first).toMatch(/#[0-9a-f]{6} 25%, #[0-9a-f]{6} 25%/);
		expect(fallbackPreviewBackground("alpha", "#123456")).toContain("#123456 0%");
	});
});
