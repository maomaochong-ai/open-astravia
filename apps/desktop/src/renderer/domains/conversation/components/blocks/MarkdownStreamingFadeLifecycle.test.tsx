// @vitest-environment jsdom
/**
 * 流式淡入的生命周期。
 *
 * 新文字由 `.streaming-fade` 包裹并挂约 220ms 的 opacity 淡入（见 streaming-fade）。
 * 放出记录只在淡入窗口内存在，窗口过去就撤掉包裹，让尾块回到纯文本节点——
 * 否则每次重渲染都要重建一遍这些 span。
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { MarkdownContent } from "@astravia-org/theme-ui/markdown";

const LABELS = {
	copy: "复制",
	file: "文件",
	rich: { svg: "SVG", failed: "失败" },
} as never;

function View({ text, isStreamingTail }: { text: string; isStreamingTail: boolean }) {
	return (
		<MarkdownContent
			text={text}
			isStreamingTail={isStreamingTail}
			theme="light"
			labels={LABELS}
			getFileIconClass={(): string => ""}
			onOpenFile={(): void => {}}
			onOpenUrl={(): void => {}}
		/>
	);
}

/** 等待 reveal 追平目标文本。 */
async function waitForCaughtUp(container: HTMLElement, sentence: string) {
	await waitFor(
		() => {
			const text = container.querySelector(".markdown-body")?.textContent ?? "";
			expect(text).toContain(sentence);
		},
		{ timeout: 3000 },
	);
}

describe("流式淡入的生命周期", () => {
	afterEach(() => {
		cleanup();
	});

	test("流出中：新放出的文字被包成淡入 span", async () => {
		const { container } = render(<View text="我先检查" isStreamingTail />);
		await waitFor(
			() => {
				expect(container.querySelectorAll(".streaming-fade").length).toBeGreaterThanOrEqual(1);
			},
			{ timeout: 3000 },
		);
	});

	test("淡入结束后撤掉包裹，尾块回到纯文本节点", async () => {
		const sentence = "我先检查配置文件，然后重启服务。";
		const { container, rerender } = render(<View text={sentence} isStreamingTail />);
		await waitForCaughtUp(container, sentence);
		// isStreamingTail 保持 true：静默期不推进，淡入窗口过去后包裹应当消失。
		rerender(<View text={sentence} isStreamingTail />);
		await waitFor(
			() => {
				expect(container.querySelectorAll(".streaming-fade").length).toBe(0);
			},
			{ timeout: 2000 },
		);
		// 正文仍然完整。
		expect(container.querySelector(".markdown-body")?.textContent).toContain(sentence);
	});

	test("撤除后新文本到达：淡入重新出现", async () => {
		const sentence = "我先检查配置文件，然后重启服务。";
		const { container, rerender } = render(<View text={sentence} isStreamingTail />);
		await waitForCaughtUp(container, sentence);
		await waitFor(
			() => {
				expect(container.querySelectorAll(".streaming-fade").length).toBe(0);
			},
			{ timeout: 2000 },
		);
		// 下一段输出开始：新文字必须重新淡入。
		rerender(<View text={`${sentence}接着我再看日志。`} isStreamingTail />);
		await waitFor(
			() => {
				expect(container.querySelectorAll(".streaming-fade").length).toBeGreaterThanOrEqual(1);
			},
			{ timeout: 3000 },
		);
	});

	test("流结束（isStreamingTail=false）：不再产生淡入包裹", async () => {
		const sentence = "我先检查配置文件，然后重启服务。";
		const { container, rerender } = render(<View text={sentence} isStreamingTail />);
		await waitForCaughtUp(container, sentence);
		rerender(<View text={sentence} isStreamingTail={false} />);
		await waitFor(
			() => {
				expect(container.querySelectorAll(".streaming-fade").length).toBe(0);
			},
			{ timeout: 2000 },
		);
		expect(container.querySelector(".markdown-body")?.textContent).toContain(sentence);
	});
});
