/**
 * 圆角通告（`frame-radius`）。
 *
 * 圆角只改画布自己的裁切是不够的：画框里带 `backdrop-filter` 的元素会在圆角外留下一块
 * 没被裁掉的模糊，因为渲染引擎不知道外层圆角变大了。所以 host 要把圆角推给引擎，而且
 * 按需挂载 / 重载的 iframe 装好 bridge 后必须补发——否则滚一次回来圆角就退成直角。
 */
import { expect, it } from "vitest";
import { BridgeHub } from "../src/canvas/bridge-client";
import { BRIDGE_MARKER } from "../engine/src/bridge-protocol";

/** 只要一个能装 message 监听的对象；这些用例不关心任何回调。 */
function startBridge(bridge: BridgeHub): void {
	bridge.start({
		onSelected: () => {},
		onExitInspect: () => {},
		onHmrUpdated: () => {},
		onRendered: () => {},
		onFrameError: () => {},
		onFrameContextMenu: () => {},
		onFrameWheel: () => {},
		onFrameSpace: () => {},
		onStorage: () => {},
	});
}

function stubFrame(): { iframe: HTMLIFrameElement; posted: Record<string, unknown>[] } {
	const posted: Record<string, unknown>[] = [];
	const iframe = document.createElement("iframe");
	Object.defineProperty(iframe, "contentWindow", {
		value: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
	});
	document.body.append(iframe);
	return { iframe, posted };
}

function ready(frameId: string, iframe: HTMLIFrameElement): void {
	window.dispatchEvent(
		new MessageEvent("message", {
			data: { [BRIDGE_MARKER]: true, type: "ready", frameId },
			source: iframe.contentWindow,
		}),
	);
}

const radiiOf = (posted: readonly Record<string, unknown>[]) =>
	posted.filter((message) => message.type === "frame-radius").map((message) => message.radius);

it("把圆角发给画框，并在 iframe 每次装好 bridge 后补发", () => {
	const bridge = new BridgeHub();
	startBridge(bridge);
	const { iframe, posted } = stubFrame();
	bridge.register("home", iframe);

	// 记下圆角，并立即发给已经挂着的 iframe。
	bridge.setRadius("home", 28);
	expect(radiiOf(posted)).toEqual([28]);

	// 位图化后重新挂载 = 又报一次 ready：错过的圆角要补回来。
	ready("home", iframe);
	expect(radiiOf(posted)).toEqual([28, 28]);

	ready("home", iframe);
	expect(radiiOf(posted)).toEqual([28, 28, 28]);

	bridge.stop();
});

it("对没注册过的画框记圆角不抛错，注册后照常补发", () => {
	const bridge = new BridgeHub();
	startBridge(bridge);
	// 视口裁剪会把 frame 的 iframe 摘掉，此时改圆角不能把整块画布带崩。
	expect(() => bridge.setRadius("gone", 16)).not.toThrow();

	const { iframe, posted } = stubFrame();
	bridge.register("gone", iframe);
	ready("gone", iframe);
	expect(radiiOf(posted)).toEqual([16]);

	bridge.stop();
});
