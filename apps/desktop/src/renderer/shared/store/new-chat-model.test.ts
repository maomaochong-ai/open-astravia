import { describe, expect, it } from "vitest";
import { resolveNewChatModel } from "./new-chat-model";

const config = {
	providers: {
		local: { models: [{ id: "first" }, { id: "family/second" }] },
		inactive: { disabled: true, models: [{ id: "disabled" }] },
	},
};

describe("resolveNewChatModel", () => {
	it("follows the open session, then the last-used model if no session is open", () => {
		expect(resolveNewChatModel(config, "local/family/second", "local/first")).toEqual({
			key: "local/family/second",
			unavailable: null,
		});
		expect(resolveNewChatModel(config, null, "local/family/second").key).toBe("local/family/second");
	});

	it("prioritizes a valid fixed default over either session model", () => {
		const fixed = { ...config, defaultModel: "local/first" };
		expect(resolveNewChatModel(fixed, "local/family/second", null).key).toBe("local/first");
	});

	it.each([{ models: undefined }, { models: [] }])(
		"keeps an explicit model ID from a non-enumerating provider ($models)",
		(custom) => {
			const unlisted = { ...config, providers: { ...config.providers, custom } };
			expect(resolveNewChatModel({ ...unlisted, defaultModel: "custom/foo" }, null, "local/first")).toEqual({
				key: "custom/foo",
				unavailable: null,
			});
			expect(resolveNewChatModel(unlisted, "custom/foo", "local/first").key).toBe("custom/foo");
		},
	);

	it("reports an unavailable model and skips disabled providers when falling back", () => {
		expect(resolveNewChatModel(config, "inactive/disabled", "local/family/second")).toEqual({
			key: "local/family/second",
			unavailable: "inactive/disabled",
		});
		const removed = { ...config, defaultModel: "deleted/gone" };
		expect(resolveNewChatModel(removed, null, null)).toEqual({ key: "local/first", unavailable: "deleted/gone" });
		expect(resolveNewChatModel({ providers: {} }, "local/first", null)).toEqual({
			key: null,
			unavailable: "local/first",
		});
	});
});
