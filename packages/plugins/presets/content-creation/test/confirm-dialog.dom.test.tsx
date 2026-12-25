// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../src/canvas/ConfirmDialog";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

describe("ConfirmDialog", () => {
	afterEach(cleanup);

	it("renders the message and routes confirm / cancel actions", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		render(
			<ConfirmDialog
				title="删除模板"
				message="删除模板「A」？"
				confirmLabel="删除"
				tone="danger"
				onConfirm={onConfirm}
				onCancel={onCancel}
			/>,
		);

		const dialog = screen.getByTestId("confirm-dialog");
		expect(dialog.getAttribute("role")).toBe("dialog");
		expect(dialog.getAttribute("aria-modal")).toBe("true");
		expect(screen.getByText("删除模板「A」？")).toBeTruthy();

		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
		expect(onConfirm).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
		expect(onCancel).toHaveBeenCalledOnce();
	});

	it("cancels on Escape and backdrop pointerdown", () => {
		const onCancel = vi.fn();
		render(<ConfirmDialog title="T" confirmLabel="OK" onConfirm={vi.fn()} onCancel={onCancel} />);

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onCancel).toHaveBeenCalledTimes(1);
		fireEvent.pointerDown(screen.getByTestId("confirm-dialog-backdrop"));
		expect(onCancel).toHaveBeenCalledTimes(2);
	});

	it("supports testId, popupAttrs and the loading state", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		render(
			<ConfirmDialog
				title="删除画布"
				confirmLabel="删除画布"
				cancelLabel="取消"
				testId="delete-canvas-confirm-dialog"
				popupAttrs={{ "data-canvas-id": "canvas-2" }}
				loading
				loadingLabel="正在删除…"
				tone="danger"
				onConfirm={onConfirm}
				onCancel={onCancel}
			/>,
		);

		const dialog = screen.getByTestId("delete-canvas-confirm-dialog");
		expect(dialog.getAttribute("data-canvas-id")).toBe("canvas-2");
		const confirm = screen.getByTestId("confirm-dialog-confirm") as HTMLButtonElement;
		const cancel = screen.getByTestId("confirm-dialog-cancel") as HTMLButtonElement;
		expect(confirm.disabled).toBe(true);
		expect(cancel.disabled).toBe(true);
		expect(confirm.getAttribute("aria-busy")).toBe("true");
		expect(confirm.textContent).toBe("正在删除…");

		fireEvent.keyDown(window, { key: "Escape" });
		fireEvent.pointerDown(screen.getByTestId("confirm-dialog-backdrop"));
		expect(onCancel).not.toHaveBeenCalled();
		expect(onConfirm).not.toHaveBeenCalled();
	});
});
