// @vitest-environment jsdom
/** Astravia 提交清理清单 → 用户逐项勾选 → 只有勾选的条目被批准。 */
import type { StorageCandidate } from "@preload/api";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let approved: unknown[] = [];
let lastScan: { candidates: StorageCandidate[] } | null = null;
const items = [
	{ id: "deps", reason: "40 天没用过" },
	{ id: "venv", reason: "项目已完成" },
	{ id: "busy", reason: "很大" },
	{ id: "/etc", reason: "伪造的路径" },
];

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../useActionApproval", () => ({
	useActionApproval: () => ({
		request: { approvalId: "1", permission: "storage.write", input: { operation: "clean", items } },
		responding: false,
		error: null,
		countdown: { formatted: "" },
		approve: (input: unknown) => approved.push(input),
		reject: () => undefined,
	}),
}));

const { StorageCleanApproval } = await import("./StorageCleanApproval");

const candidate = (id: string, extra: Partial<StorageCandidate>): StorageCandidate => ({
	id,
	kind: "dependencies",
	group: "projects",
	path: `workspace/${id}`,
	bytes: 1024,
	lastActiveAt: null,
	tier: "review",
	disposal: "delete",
	restoreCommand: "npm ci",
	evidence: [],
	...extra,
});

beforeEach(() => {
	approved = [];
	lastScan = {
		candidates: [
			candidate("deps", {}),
			candidate("venv", { kind: "python-venv", disposal: "trash" }),
			candidate("busy", { blocked: "in-use" }),
		],
	};
	(window as unknown as { astravia: unknown }).astravia = { storage: { getLastScan: async () => lastScan } };
});
afterEach(cleanup);

const confirmButton = () => screen.getByRole("button", { name: "manageApproval.storage.ops.clean.confirm" });

describe("清理审批", () => {
	it("可还原的默认勾选；进废纸篓的默认不勾选；占用中的不能勾选；扫描里没有的不出现", async () => {
		render(<StorageCleanApproval />);
		const boxes = (await screen.findAllByRole("checkbox")) as HTMLInputElement[];
		expect(boxes.map(({ checked, disabled }) => [checked, disabled])).toEqual([
			[true, false],
			[false, false],
			[false, true],
		]);
		expect(screen.queryByText("伪造的路径")).toBeNull();

		await userEvent.click(confirmButton());
		expect(approved).toEqual([{ operation: "clean", items: [items[0]] }]);
	});

	it("用户改动勾选后只批准勾选的条目，一项都不选时不能确认", async () => {
		render(<StorageCleanApproval />);
		const [deps, venv] = await screen.findAllByRole("checkbox");
		await userEvent.click(deps!);
		expect(confirmButton()).toHaveProperty("disabled", true);
		await userEvent.click(venv!);
		await userEvent.click(confirmButton());
		expect(approved).toEqual([{ operation: "clean", items: [items[1]] }]);
	});

	it("扫描已过期时说明原因并且不能确认", async () => {
		lastScan = null;
		render(<StorageCleanApproval />);
		expect(await screen.findByText("manageApproval.storage.ops.clean.outdated")).toBeTruthy();
		expect(confirmButton()).toHaveProperty("disabled", true);
	});
});
