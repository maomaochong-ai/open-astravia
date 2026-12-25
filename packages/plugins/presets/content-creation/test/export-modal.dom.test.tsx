// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { ExportModal } from "../src/studio/ExportModal";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

function renderModal(overrides: Partial<Parameters<typeof ExportModal>[0]> = {}) {
	const initial = {
		aspect: "16:9" as const,
		resolution: "720p" as const,
		fps: 30,
		keepOriginalAudio: true,
		subtitles: true,
		...overrides,
	};
	const props = {
		...initial,
		onExport: vi.fn(),
		onClose: vi.fn(),
		...overrides,
	};
	function ControlledModal(modalProps: Parameters<typeof ExportModal>[0]) {
		const [values, setValues] = useState({
			aspect: modalProps.aspect,
			resolution: modalProps.resolution,
			fps: modalProps.fps,
			keepOriginalAudio: modalProps.keepOriginalAudio,
			subtitles: modalProps.subtitles,
		});
		return (
			<ExportModal
				{...modalProps}
				{...values}
				onChange={(next) => setValues(next)}
			/>
		);
	}
	render(<ControlledModal {...props} />);
	return props;
}

describe("ExportModal", () => {
	afterEach(cleanup);

	it("renders export fields and returns the selected options", () => {
		const props = renderModal();
		const dialog = screen.getByTestId("export-modal");
		expect(dialog.getAttribute("role")).toBe("dialog");
		expect(dialog.getAttribute("aria-modal")).toBe("true");

		fireEvent.change(screen.getByTestId("export-modal-aspect"), { target: { value: "9:16" } });
		fireEvent.change(screen.getByTestId("export-modal-resolution"), { target: { value: "1080p" } });
		fireEvent.change(screen.getByTestId("export-modal-fps"), { target: { value: "24" } });
		fireEvent.click(screen.getByTestId("export-modal-audio"));
		fireEvent.click(screen.getByTestId("export-modal-subtitles"));

		fireEvent.click(screen.getByTestId("export-modal-confirm"));
		expect(props.onExport).toHaveBeenCalledWith({
			aspect: "9:16",
			resolution: "1080p",
			fps: 24,
			keepOriginalAudio: false,
			subtitles: false,
		});
	});

	it("shows the progress bar and percentage while exporting", () => {
		renderModal({ exporting: true, progress: 0.5 });
		expect(screen.getByTestId("export-modal-progress")).toBeTruthy();
		expect(screen.getByText("timeline.export.progress")).toBeTruthy();
		const bar = document.body.querySelector(".otv-export-progress-bar") as HTMLElement;
		expect(bar.style.width).toBe("50%");
	});

	it("shows the completed result and closes without re-exporting", () => {
		const props = renderModal({ result: "C:\\out\\final.mp4" });
		expect(screen.getByTestId("export-modal-success")).toBeTruthy();
		expect(screen.queryByTestId("export-modal-cancel")).toBeNull();
		fireEvent.click(screen.getByTestId("export-modal-confirm"));
		expect(props.onExport).not.toHaveBeenCalled();
		expect(props.onClose).toHaveBeenCalledOnce();
	});

	it("summarises the export specs including subtitle count", () => {
		renderModal({ aspect: "9:16", resolution: "1080p", fps: 24, subtitleCount: 3 });
		const specs = screen.getByTestId("export-modal-specs");
		expect(specs.textContent).toContain("9:16 · 1080P · 24 fps");
		expect(specs.textContent).toContain("studio.editor.subtitleCount");
		fireEvent.change(screen.getByTestId("export-modal-aspect"), { target: { value: "16:9" } });
		fireEvent.change(screen.getByTestId("export-modal-fps"), { target: { value: "30" } });
		expect(screen.getByTestId("export-modal-specs").textContent).toContain("16:9 · 1080P · 30 fps");
	});

	it("closes from cancel, Escape and the backdrop", () => {
		const props = renderModal();
		fireEvent.click(screen.getByTestId("export-modal-cancel"));
		expect(props.onClose).toHaveBeenCalledTimes(1);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(props.onClose).toHaveBeenCalledTimes(2);
		fireEvent.pointerDown(screen.getByTestId("export-modal-backdrop"));
		expect(props.onClose).toHaveBeenCalledTimes(3);
	});

	it("routes the in-flight cancel button to onCancelExport instead of closing", () => {
		const onCancelExport = vi.fn();
		const props = renderModal({ exporting: true, progress: 0.2, onCancelExport });
		fireEvent.click(screen.getByTestId("export-modal-cancel"));
		expect(onCancelExport).toHaveBeenCalledOnce();
		expect(props.onClose).not.toHaveBeenCalled();
	});

	it("copies the completed output path and flips the button label", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		try {
			renderModal({ result: "C:\\out\\final.mp4" });
			const complete = screen.getByTestId("export-modal-complete");
			expect(complete.className).toContain("otv-export-complete");
			expect(screen.getByTestId("export-modal-path").textContent).toBe("C:\\out\\final.mp4");
			const copy = screen.getByTestId("export-modal-copy-path");
			expect(copy.textContent).toBe("studio.editor.copyPath");

			fireEvent.click(copy);
			await waitFor(() => expect(writeText).toHaveBeenCalledWith("C:\\out\\final.mp4"));
			await waitFor(() =>
				expect(screen.getByTestId("export-modal-copy-path").textContent).toBe("studio.editor.pathCopied"),
			);
		} finally {
			delete (navigator as { clipboard?: unknown }).clipboard;
		}
	});

	it("keeps the original copy label when the clipboard API is unavailable", async () => {
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		try {
			renderModal({ result: "C:\\out\\final.mp4" });
			fireEvent.click(screen.getByTestId("export-modal-copy-path"));
			await Promise.resolve();
			expect(screen.getByTestId("export-modal-copy-path").textContent).toBe("studio.editor.copyPath");
		} finally {
			delete (navigator as { clipboard?: unknown }).clipboard;
		}
	});
});
