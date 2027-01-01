// @vitest-environment jsdom

import type { SwarmLandingRecord, SwarmWorker } from "@astravia/agent-swarm";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { readonly count?: number }) =>
			options?.count === undefined ? key : `${key}:${options.count}`,
		i18n: { language: "zh-CN" },
	}),
}));

const { SwarmLandingLog } = await import("./SwarmLandingLog");

const workers: SwarmWorker[] = [
	{ id: "worker-1", handle: "api", sessionId: "", state: "completed" },
	{ id: "worker-2", handle: "docs", sessionId: "", state: "completed" },
];

const files = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"];

function landing(overrides: Partial<SwarmLandingRecord>): SwarmLandingRecord {
	return {
		id: "landing-1",
		workerId: "worker-1",
		files,
		status: "landed",
		at: 1000,
		...overrides,
	};
}

describe("SwarmLandingLog", () => {
	it("lists landings newest first with the worker name, file count and folded files", () => {
		const onOpenFile = vi.fn();
		render(
			<SwarmLandingLog
				landings={[
					landing({ id: "old", workerId: "worker-1", at: 1000 }),
					landing({ id: "new", workerId: "worker-2", at: 2000, files: ["docs/guide.md"] }),
				]}
				workers={workers}
				onOpenFile={onOpenFile}
				busy={false}
				readOnly={false}
				onUndo={vi.fn()}
				onRestore={vi.fn()}
			/>,
		);
		const rows = [...document.querySelectorAll<HTMLElement>("[data-landing]")];
		expect(rows.map((row) => row.dataset.landing)).toEqual(["new", "old"]);
		expect(rows[0]?.textContent).toContain("@docs");
		expect(rows[1]?.textContent).toContain("@api");
		expect(rows[1]?.textContent).toContain("landingLog.files:5");
		expect(rows[1]?.textContent).not.toContain("src/e.ts");

		fireEvent.click(screen.getByText("landingLog.moreFiles:1"));
		expect(rows[1]?.textContent).toContain("src/e.ts");
		fireEvent.click(screen.getByText("src/b.ts"));
		expect(onOpenFile).toHaveBeenCalledWith(files, 1);
	});

	it("offers undo only for a landed record while the swarm is editable", () => {
		const onUndo = vi.fn();
		const onRestore = vi.fn();
		const { rerender } = render(
			<SwarmLandingLog
				landings={[
					landing({ id: "l1", verified: true }),
					landing({ id: "l2", status: "undone", at: 2000 }),
					landing({
						id: "l3",
						workerId: "worker-2",
						kind: "discarded",
						status: "discarded",
						at: 3000,
					}),
					landing({
						id: "l4",
						workerId: "worker-2",
						kind: "discarded",
						status: "restored",
						at: 4000,
					}),
				]}
				workers={workers}
				onOpenFile={vi.fn()}
				busy={false}
				readOnly={false}
				onUndo={onUndo}
				onRestore={onRestore}
			/>,
		);
		expect(screen.getByText("landingLog.undone")).toBeTruthy();
		expect(screen.getByText("landingLog.restored")).toBeTruthy();
		expect(screen.getByText(/landingLog\.verified/)).toBeTruthy();
		expect(screen.getAllByText("landingLog.discarded").length).toBe(2);
		fireEvent.click(screen.getAllByText("landingLog.undo")[0]!);
		expect(onUndo).toHaveBeenCalledWith("l1");
		fireEvent.click(screen.getByText("landingLog.restore"));
		expect(onRestore).toHaveBeenCalledWith("l3");

		rerender(
			<SwarmLandingLog
				landings={[landing({ id: "l1" })]}
				workers={workers}
				onOpenFile={vi.fn()}
				busy={false}
				readOnly
				onUndo={onUndo}
				onRestore={onRestore}
			/>,
		);
		expect(screen.queryByText("landingLog.undo")).toBeNull();
	});

	it("resolves a legacy landing stored with the worker handle and names its avatar", () => {
		render(
			<SwarmLandingLog
				landings={[landing({ id: "legacy", workerId: "docs", kind: undefined, verified: undefined, verdictOutdated: undefined })]}
				workers={workers}
				onOpenFile={vi.fn()}
				busy={false}
				readOnly={false}
				onUndo={vi.fn()}
				onRestore={vi.fn()}
			/>,
		);
		const row = document.querySelector('[data-landing="legacy"]')!;
		expect(row.textContent).toContain("@docs");
		expect(row.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("@docs");
		// 旧记录缺省 kind 时按 landed 处理。
		expect(row.getAttribute("data-landing-kind")).toBe("landed");
	});
});
