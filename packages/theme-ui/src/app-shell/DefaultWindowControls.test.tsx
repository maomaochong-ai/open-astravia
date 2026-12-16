import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DefaultWindowControls } from "./DefaultWindowControls";

const model = {
	isMac: false,
	isMaximized: false,
	controls: [
		{ kind: "minimize" as const, label: "Minimize", action: () => {} },
		{ kind: "maximize" as const, label: "Maximize", action: () => {} },
		{ kind: "close" as const, label: "Close", action: () => {} },
	],
};

describe("DefaultWindowControls", () => {
	it("wraps standalone Windows / Linux window controls in a glass button group", () => {
		const markup = renderToStaticMarkup(<DefaultWindowControls model={model} />);

		expect(markup).toContain('data-slot="button-group"');
		expect(markup).toContain('data-variant="glass"');
		expect(markup).toContain('aria-label="Minimize"');
		expect(markup).toContain('aria-label="Maximize"');
		expect(markup).toContain('aria-label="Close"');
	});
});
