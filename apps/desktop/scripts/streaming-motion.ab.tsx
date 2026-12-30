import { SegmentShell } from "@astravia-org/theme-ui/chat/MessageBlockSegmentsView";
import { ProgressGroup } from "@astravia-org/theme-ui/chat/ProgressGroupView";
import { MarkdownContent } from "@astravia-org/theme-ui/markdown";
import { setStreamingMotionOverride, type StreamingMotion } from "@astravia-org/theme-ui/shared/streaming-motion";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createTailClimb } from "../src/renderer/shared/components/message-feed/tail-climb";
import { installLiveAnimations } from "../src/renderer/shared/lib/live-animations";
import "../src/renderer/styles.css";

const PARAGRAPH =
	"流式输出的丝滑感主要来自**放字节奏**，而不是渲染框架本身。Each batch of tokens arrives in bursts, so the client has to pace them, 再配合 `opacity` 淡入，读起来才会连续自然。When the pacing is uneven the eye notices every jump immediately.\n\n";
const CHARS_PER_SECOND = 300;
/** 测连续性用常见的出字速度：约每 0.6 秒一行，最能看出滚动是否走走停停。 */
const READING_CHARS_PER_SECOND = 150;
/** 宿主每 100ms 交付一批增量，与 useSessionEventController 一致。 */
const DELTA_INTERVAL_MS = 100;
const MEASURE_MS = 2400;
const SMOOTHNESS_MEASURE_MS = 5000;

export type Scenario = "text-short" | "text-long" | "text-huge" | "tools";
const HISTORY: Record<Exclude<Scenario, "tools">, number> = { "text-short": 8, "text-long": 50, "text-huge": 100 };
const LABELS = { copy: "Copy", copied: "Copied" };
const noop = () => {};
const noIcon = () => "";

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function Text({ text }: { text: string }) {
	return (
		<MarkdownContent
			text={text}
			isStreamingTail
			theme="light"
			labels={LABELS}
			getFileIconClass={noIcon}
			onOpenFile={noop}
			onOpenUrl={noop}
		/>
	);
}

/** 每 300ms 开始一步新工具，上一步同时完成；每 1.2 秒开合一次。 */
function Tools({ elapsed }: { elapsed: number }) {
	const running = Math.min(12, Math.floor(elapsed / 300) + 1);
	const steps = Array.from({ length: running }, (_, index) => `读取 src/net/file-${index}.ts`);
	return (
		<ProgressGroup.Root
			blockCount={running}
			done={false}
			expanded={Math.floor(elapsed / 1200) % 2 === 0}
			onToggle={noop}
		>
			<ProgressGroup.Trigger>
				<ProgressGroup.Status />
				<ProgressGroup.Title>{steps.at(-1)}</ProgressGroup.Title>
				<ProgressGroup.Chevron />
			</ProgressGroup.Trigger>
			<ProgressGroup.Content>
				{steps.map((step, index) => (
					<ProgressGroup.RowRoot key={step}>
						<ProgressGroup.RowFrame>
							<ProgressGroup.RowTrigger>
								<ProgressGroup.RowStatus status={index === running - 1 ? "pending" : "success"} />
								<ProgressGroup.RowText>{step}</ProgressGroup.RowText>
								<ProgressGroup.RowChevron />
							</ProgressGroup.RowTrigger>
						</ProgressGroup.RowFrame>
					</ProgressGroup.RowRoot>
				))}
			</ProgressGroup.Content>
		</ProgressGroup.Root>
	);
}

/** 画面上「可见的字量」：正在淡入的字按当前不透明度折算。 */
function inkOf(host: HTMLElement): number {
	let ink = host.textContent?.length ?? 0;
	for (const span of host.querySelectorAll(".streaming-fade")) {
		ink -= (span.textContent?.length ?? 0) * (1 - Number(getComputedStyle(span).opacity));
	}
	return ink;
}

export interface VariantHooks {
	readonly begin: () => Promise<void>;
	readonly end: () => Promise<void>;
}

export async function runVariant(motion: StreamingMotion, scenario: Scenario, smoothness: boolean, hooks: VariantHooks) {
	setStreamingMotionOverride(motion);
	const uninstall = installLiveAnimations();
	const charsPerSecond = smoothness ? READING_CHARS_PER_SECOND : CHARS_PER_SECOND;
	const measureMs = smoothness ? SMOOTHNESS_MEASURE_MS : MEASURE_MS;
	const scroller = document.createElement("div");
	scroller.style.cssText = "height:100vh;overflow:hidden;padding:0 24px";
	const host = document.createElement("div");
	// 与消息列表的底部留白一致（MessageFeedLayoutList 的 pb-8）。
	host.style.paddingBottom = "32px";
	scroller.append(host);
	document.body.append(scroller);
	const root = createRoot(host);
	const history = scenario === "tools" ? "" : PARAGRAPH.repeat(HISTORY[scenario]);
	const incoming = PARAGRAPH.repeat(10);
	const show = (node: ReactNode) => root.render(<SegmentShell animateIn>{node}</SegmentShell>);
	const render = (elapsed: number) =>
		show(
			scenario === "tools" ? (
				<Tools elapsed={elapsed} />
			) : (
				<Text text={history + incoming.slice(0, Math.floor((elapsed / 1000) * charsPerSecond))} />
			),
		);
	render(0);
	await pause(900);

	await hooks.begin();
	const start = performance.now();
	const feed = setInterval(() => render(performance.now() - start), DELTA_INTERVAL_MS);
	const gaps: number[] = [];
	const inks: number[] = [];
	const tops: number[] = [];
	const climb = createTailClimb();
	let written = -1;
	await new Promise<void>((resolve) => {
		let last = start;
		const tick = (now: number) => {
			gaps.push(now - last);
			// 跟随到底，与 useMessageFeedScrollModel 的两种效果一致。
			const target = scroller.scrollHeight - scroller.clientHeight;
			const distance = target - scroller.scrollTop;
			if (motion === "smooth") {
				if (written < 0 || distance > scroller.clientHeight) climb.moveTo(target);
				climb.step(now, target);
				const next = Math.round(climb.position() * devicePixelRatio) / devicePixelRatio;
				if (next !== written) scroller.scrollTop = next;
				written = next;
			} else if (distance > scroller.clientHeight) scroller.scrollTop += distance;
			else if (distance > 0.5) {
				scroller.scrollTop += Math.min(distance, Math.max(1, distance * (1 - Math.exp(-(now - last) / 60))));
			}
			last = now;
			if (smoothness) {
				inks.push(inkOf(host));
				tops.push(scroller.scrollTop);
			}
			if (now - start >= measureMs) resolve();
			else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	clearInterval(feed);
	await hooks.end();
	root.unmount();
	scroller.remove();
	uninstall();
	setStreamingMotionOverride(null);

	const sorted = gaps.slice(2).sort((a, b) => a - b);
	// 每 100ms 的上升速度；起步的 1.5 秒不计。标准差 / 均值越小越接近匀速。
	const steps = Math.round(100 / (measureMs / Math.max(1, tops.length)));
	const speeds = tops.slice(Math.round(tops.length * 0.3)).flatMap((top, index, all) => (index < steps ? [] : [top - (all[index - steps] ?? 0)]));
	const mean = speeds.reduce((sum, speed) => sum + speed, 0) / Math.max(1, speeds.length);
	const deviation = Math.sqrt(speeds.reduce((sum, speed) => sum + (speed - mean) ** 2, 0) / Math.max(1, speeds.length));
	// 前半秒还没有稳定出字，不计入。
	const deltas = inks.slice(30).flatMap((ink, index, all) => (index === 0 ? [] : [ink - (all[index - 1] ?? 0)]));
	return {
		p95FrameMs: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
		maxFrameMs: sorted.at(-1) ?? 0,
		scrollUnevenness: speeds.length === 0 || mean === 0 ? null : (100 * deviation) / mean,
		scrollStill:
			speeds.length === 0 ? null : (100 * speeds.filter((speed) => speed < 0.5).length) / speeds.length,
		movingFrames: deltas.length === 0 ? null : (100 * deltas.filter((delta) => delta > 0.01).length) / deltas.length,
	};
}
