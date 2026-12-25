// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentNodeHandle, getContentNodePortChannel } from "../src/node/ContentNodeHandle";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

vi.mock("@xyflow/react", () => ({
	Position: { Left: "left", Right: "right" },
	Handle: (props: Record<string, unknown>) => (
		<div
			data-testid="rf-handle"
			data-type={String(props.type)}
			className={String(props.className)}
			onClick={props.onClick as ((event: unknown) => void) | undefined}
		/>
	),
}));

describe("ContentNodeHandle channel classes", () => {
	afterEach(cleanup);

	it("maps node kinds to port channels", () => {
		expect(getContentNodePortChannel("prompt")).toBe("text");
		expect(getContentNodePortChannel("output")).toBe("text");
		expect(getContentNodePortChannel("image-generator")).toBe("image");
		expect(getContentNodePortChannel("asset")).toBe("image");
		expect(getContentNodePortChannel("video-generator")).toBe("video");
		expect(getContentNodePortChannel("stage3d")).toBe("image");
		expect(getContentNodePortChannel("director")).toBe("text");
		expect(getContentNodePortChannel("editor")).toBe("video");
		expect(getContentNodePortChannel("audio-generator")).toBe("audio");
	});

	it("adds the upstream handle-port and channel classes", () => {
		const { getAllByTestId } = render(
			<ContentNodeHandle label="Image input" side="left" type="target" active selected channel="image" />,
		);
		const classes = getAllByTestId("rf-handle").map((node) => node.className);
		const actionHandle = classes.find((cls) => cls.includes("otv-handle-port"));
		expect(actionHandle).toBeTruthy();
		expect(actionHandle).toContain("otv-handle-left");
		expect(actionHandle).toContain("otv-port-ch-image");
		// Upstream 26px handle body: no Tailwind transparent/border overrides.
		expect(actionHandle).not.toContain("!bg-transparent");
		expect(actionHandle).not.toContain("!border-0");
	});

	it("reports the clicked action port position for the quick-connect menu", () => {
		const onActionClick = vi.fn();
		const { getAllByTestId } = render(
			<ContentNodeHandle label="Output" side="right" type="source" active selected onActionClick={onActionClick} />,
		);
		const actionHandle = getAllByTestId("rf-handle").find((node) => node.className.includes("otv-handle-port"))!;
		fireEvent.click(actionHandle);
		expect(onActionClick).toHaveBeenCalledTimes(1);
		expect(onActionClick.mock.calls[0]?.[0]).toEqual({ x: expect.any(Number), y: expect.any(Number) });
	});
});
