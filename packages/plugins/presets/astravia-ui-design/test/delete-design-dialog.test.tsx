// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DeleteDesignDialog } from "../src/gallery/DeleteDesignDialog";

vi.mock("../src/plugin-context", () => {
	const deleted: string[] = [];
	const removed: string[] = [];
	return {
		getPluginCtx: () => ({
			fs: {
				delete: async (path: string) => {
					deleted.push(path);
				},
			},
			official: {
				projects: {
					remove: async (cwd: string) => {
						removed.push(cwd);
					},
				},
			},
		}),
		deleted,
		removed,
	};
});

import { deleteDesignProject } from "../src/gallery/gallery-actions";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
});

function type(value: string): void {
	const field = document.body.querySelector("input");
	if (!field) throw new Error("missing input");
	act(() => {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		setter?.call(field, value);
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

function confirmButton(): HTMLButtonElement {
	const button = [...document.body.querySelectorAll("button")].at(-1);
	if (!button) throw new Error("missing confirm button");
	return button;
}

describe("DeleteDesignDialog", () => {
	it("only enables delete after the exact project name is typed", () => {
		const onConfirm = vi.fn();
		act(() => {
			root.render(
				<DeleteDesignDialog
					name="landing"
					title="Delete landing"
					description="Removes the design"
					confirmHint="Type landing"
					confirmLabel="Delete"
					cancelLabel="Cancel"
					danger
					onConfirm={onConfirm}
					onCancel={() => undefined}
				/>,
			);
		});
		expect(confirmButton().disabled).toBe(true);
		type("Landing");
		expect(confirmButton().disabled).toBe(true);
		type("landing");
		expect(confirmButton().disabled).toBe(false);
		act(() => confirmButton().click());
		expect(onConfirm).toHaveBeenCalledOnce();
	});
});

describe("deleteDesignProject", () => {
	it("removes every design file and unregisters the project without deleting the directory", async () => {
		await deleteDesignProject({
			cwd: "/workspace/landing",
			designs: [{ astraviaDesignPath: "/workspace/landing/a.astd" }, { astraviaDesignPath: "/workspace/landing/b.astd" }],
		});
		const ctx = await vi.importMock<{ deleted: string[]; removed: string[] }>("../src/plugin-context");
		expect(ctx.deleted).toEqual(["/workspace/landing/a.astd", "/workspace/landing/b.astd"]);
		expect(ctx.removed).toEqual(["/workspace/landing"]);
	});
});
