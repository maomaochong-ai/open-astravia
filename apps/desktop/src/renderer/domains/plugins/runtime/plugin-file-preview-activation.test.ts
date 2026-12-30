import { afterEach, describe, expect, it } from "vitest";
import {
	ensureDeferredFilePreviewPlugins,
	isDeferredFilePreviewPlugin,
	isDeferredFilePreviewPluginsPending,
	partitionDeferredFilePreviewPlugins,
	registerDeferredFilePreviewActivator,
	setDeferredFilePreviewPluginsPending,
} from "./plugin-file-preview-activation";

afterEach(() => {
	setDeferredFilePreviewPluginsPending(false);
});

describe("deferred file preview plugin classification", () => {
	it("defers plugins whose only capabilities are file previews", () => {
		expect(isDeferredFilePreviewPlugin({ permissions: ["ui.slot.file-preview"] })).toBe(true);
		expect(isDeferredFilePreviewPlugin({ permissions: ["ui.slot.file-preview", "ui.shortcuts.register"] })).toBe(
			true,
		);
		expect(
			partitionDeferredFilePreviewPlugins([
				{ id: "office", permissions: ["ui.slot.file-preview"] },
				{ id: "git", permissions: ["ui.slot.file-preview", "fs.read"] },
			]),
		).toEqual({
			eager: [{ id: "git", permissions: ["ui.slot.file-preview", "fs.read"] }],
			deferred: [{ id: "office", permissions: ["ui.slot.file-preview"] }],
		});
	});

	it("does not defer plugins that contribute no permissions or other capabilities", () => {
		expect(isDeferredFilePreviewPlugin({ permissions: [] })).toBe(false);
		expect(isDeferredFilePreviewPlugin({ permissions: ["ui.slot.header-action"] })).toBe(false);
		expect(isDeferredFilePreviewPlugin({ permissions: ["ui.slot.file-preview", "agent.tools.register"] })).toBe(
			false,
		);
	});
});

describe("deferred file preview activation", () => {
	it("runs the registered activator once while pending and clears pending after it resolves", async () => {
		setDeferredFilePreviewPluginsPending(true);
		expect(isDeferredFilePreviewPluginsPending()).toBe(true);
		const state = { activations: 0 };
		let release!: () => void;
		const unregister = registerDeferredFilePreviewActivator(async () => {
			state.activations += 1;
			await new Promise<void>((resolve) => {
				release = () => {
					setDeferredFilePreviewPluginsPending(false);
					resolve();
				};
			});
		});

		const first = ensureDeferredFilePreviewPlugins();
		const second = ensureDeferredFilePreviewPlugins();
		expect(state.activations).toBe(1);
		expect(isDeferredFilePreviewPluginsPending()).toBe(true);
		release();
		await Promise.all([first, second]);
		expect(isDeferredFilePreviewPluginsPending()).toBe(false);
		unregister();
	});

	it("is a no-op when nothing is pending or no host is mounted", async () => {
		const state = { activations: 0 };
		const unregister = registerDeferredFilePreviewActivator(async () => {
			state.activations += 1;
		});
		await ensureDeferredFilePreviewPlugins();
		expect(state.activations).toBe(0);
		setDeferredFilePreviewPluginsPending(true);
		unregister();
		await ensureDeferredFilePreviewPlugins();
		expect(state.activations).toBe(0);
	});
});
