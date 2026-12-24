import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActivityPanel } from "./ActivityPanel";
import { ActivityPanelFrame } from "./ActivityPanelFrame";

describe("ActivityPanelFrame", () => {
	it("keeps only the top-left corner and the left and top edges", () => {
		const markup = renderToStaticMarkup(
			<ActivityPanelFrame>
				<span>内容</span>
			</ActivityPanelFrame>,
		);
		expect(markup).toContain("rounded-tl-xl");
		expect(markup).toContain("border-l border-t border-border/60");
		expect(markup).not.toContain("rounded-tr-");
		expect(markup).not.toContain("rounded-bl-");
		expect(markup).not.toContain("rounded-br-");
		expect(markup).not.toContain("border-r");
		expect(markup).not.toContain("border-b ");
	});
});

describe("ActivityPanel header", () => {
	it("leaves room between the tab row and the window header buttons", () => {
		const markup = renderToStaticMarkup(
			<ActivityPanel.Root isOpen width={360} minWidth={200} maxWidth={800} onOpenChange={() => undefined}>
				<ActivityPanel.Header>标签</ActivityPanel.Header>
			</ActivityPanel.Root>,
		);
		expect(markup).toContain("pt-3");
	});
});

describe("ActivityPanel width clamp", () => {
	function renderPanel(width: number): string {
		return renderToStaticMarkup(
			<ActivityPanel.Root isOpen width={width} minWidth={200} maxWidth={500} onOpenChange={() => undefined}>
				<ActivityPanel.Desktop>
					<ActivityPanel.Surface>内容</ActivityPanel.Surface>
				</ActivityPanel.Desktop>
			</ActivityPanel.Root>,
		);
	}

	it("clamps a wider-than-max width so the panel never squeezes the conversation", () => {
		const markup = renderPanel(900);
		expect(markup).toContain("width:500px");
		expect(markup).not.toContain("width:900px");
	});

	it("clamps a narrower-than-min width and caps the surface at its container", () => {
		const markup = renderPanel(120);
		expect(markup).toContain("width:200px");
		expect(markup).not.toContain("width:120px");
		expect(markup).toContain("max-width:100%");
	});
});
