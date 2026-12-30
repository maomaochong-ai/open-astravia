/** 拖动侧边栏 / 活动面板宽度的压测页，由 panel-resize.bench.mjs 构建并驱动；会话与留言沿用蜂巢压测的合成数据。 */
import { AppFrame, MainContentFrame, SidebarDock } from "@astravia-org/theme-ui/layout";
import { SidebarPanel } from "@astravia-org/theme-ui/sidebar";
import { DefaultChatView } from "@domains/conversation/components/chat-view/DefaultChatView";
import { SessionConversation } from "@domains/conversation/session-conversation/SessionConversation";
import { PluginMarkdownProvider } from "@domains/plugins/components/PluginMarkdownProvider";
import { i18n } from "@shared/i18n";
import { useCallback, useRef, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { mount as mountBase, SESSION, WORKSPACE } from "./swarm-render.bench.tsx";

const ACTIVITY = { enablePluginTabs: false, enabledBuiltinTabs: ["todo", "swarm"] } as const;
const ROWS = Array.from({ length: 60 }, (_, index) => `整理第 ${index + 1} 个会话的读取入口 and its follow-up tests`);

/** 与 useSidebarModel 的拖动写法一致：拖动中直接写占位与面板的宽度，松手才进 React。 */
function Sidebar({ width, onCommit }: { readonly width: number; readonly onCommit: (width: number) => void }) {
	const panel = useRef<HTMLDivElement | null>(null);
	const live = useRef(width);
	const setPanel = useCallback((element: HTMLDivElement | null) => {
		panel.current = element;
	}, []);
	return (
		<SidebarPanel
			width={width}
			panelRef={setPanel}
			onResize={(delta) => {
				live.current = Math.min(480, Math.max(200, live.current + delta));
				const dock = panel.current?.closest<HTMLElement>(".sidebar-dock");
				if (panel.current) panel.current.style.width = `${live.current}px`;
				if (dock) dock.style.width = `${live.current}px`;
			}}
			onResizeEnd={() => onCommit(live.current)}
		>
			<div className="min-h-0 flex-1 overflow-y-auto p-2" data-scroll-fade="">
				{ROWS.map((row) => (
					<div key={row} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px]">
						<span className="size-2 rounded-full bg-primary" />
						<span className="min-w-0 flex-1 truncate">{row}</span>
						<span className="text-muted-foreground text-xs">3 分钟</span>
					</div>
				))}
			</div>
		</SidebarPanel>
	);
}

function ResizePage() {
	const [width, setWidth] = useState(260);
	return (
		<I18nextProvider i18n={i18n}>
			<PluginMarkdownProvider>
				<AppFrame className="app-frame text-foreground">
					<SidebarDock className="sidebar-dock" visible width={width}>
						<Sidebar width={width} onCommit={setWidth} />
					</SidebarDock>
					<MainContentFrame
						className="app-main-frame"
						headerOverlay
						header={<div className="h-11 px-4 pt-3 text-sm">压测会话</div>}
					>
						<DefaultChatView workspace={WORKSPACE} workSurface={null} activity={ACTIVITY}>
							<SessionConversation sessionId={SESSION} workspace={WORKSPACE} />
						</DefaultChatView>
					</MainContentFrame>
				</AppFrame>
			</PluginMarkdownProvider>
		</I18nextProvider>
	);
}

export const mount = (options: { swarm: boolean }): Promise<void> => mountBase(options, ResizePage);
export { pushView } from "./swarm-render.bench.tsx";

/** 开始记帧间隔；返回的函数停止并汇总。 */
let gaps: number[] = [];
let recording = false;
export function startFrames(): void {
	gaps = [];
	recording = true;
	let last = performance.now();
	const tick = (now: number): void => {
		if (!recording) return;
		gaps.push(now - last);
		last = now;
		requestAnimationFrame(tick);
	};
	requestAnimationFrame((now) => {
		last = now;
		requestAnimationFrame(tick);
	});
}
export function stopFrames() {
	recording = false;
	const sorted = [...gaps].sort((a, b) => a - b);
	const at = (ratio: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
	return { frames: gaps.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}
