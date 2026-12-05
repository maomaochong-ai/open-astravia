/**
 * 交互期的临时位图：iframe 只做透明处理，不从布局里摘掉。
 *
 * `display:none` 会让 iframe 失去布局——交互一结束，滚轮继续转发算到的就是错的滚动位置，
 * 页面看起来「跳」回顶部。所以 parked 只压 opacity，保留 display。
 */
import { expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { BridgeHub } from "../src/canvas/bridge-client";
import { FrameView } from "../src/canvas/FrameView";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bridge = { register: () => {}, setRadius: () => {} } as unknown as BridgeHub;

function renderFrame(parked: boolean, raster: string | null = null): { host: HTMLElement; cleanup: () => void } {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(
			<FrameView
				frame={{ id: "home", title: "Home dynamics", x: 0, y: 0, width: 390, height: 1046 }}
				port={1234}
				getZoom={() => 1}
				bridge={bridge}
				selected={false}
				entered={false}
				interactive={false}
				resizable={false}
				mounted
				live={false}
				parked={parked}
				raster={raster}
				reloadNonce={0}
				paintTick={0}
				moveDelta={null}
				resizeRect={null}
				placement={null}
				activity={undefined}
				buildError={null}
				renaming={false}
				onSelect={() => {}}
				onContextMenu={() => {}}
				onRenameStart={() => {}}
				onRenameCommit={() => {}}
				onRenameCancel={() => {}}
				onDragStart={() => {}}
				onDragDelta={() => {}}
				onDragEnd={() => {}}
			/>,
		);
	});
	return {
		host,
		cleanup: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

it("交互期把真实 iframe 透明化但保留布局", () => {
	// parked 只在「已有位图」时才有意义。
	const parked = renderFrame(true, "data:image/png;base64,AAAA");
	const parkedIframe = parked.host.querySelector("iframe");
	expect(parkedIframe?.style.display).toBe("block");
	expect(Number(parkedIframe?.style.opacity)).toBe(0);
	parked.cleanup();

	// 不 parked：透明处理必须撤掉，否则交互一结束画面就永久空白。
	const live = renderFrame(false, "data:image/png;base64,AAAA");
	const liveIframe = live.host.querySelector("iframe");
	expect(liveIframe?.style.opacity).toBe("");
	live.cleanup();
});
