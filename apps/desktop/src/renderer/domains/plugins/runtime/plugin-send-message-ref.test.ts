// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { pluginSendMessageRef as bridgeRef } from "./plugin-host-bridge";
import { getPluginHostBridgeRuntimeState } from "./plugin-host-bridge-runtime-state";
import { pluginSendMessageRef as leafRef } from "./plugin-send-message-ref";

describe("pluginSendMessageRef", () => {
	it("shares the same singleton ref across the leaf module, bridge, and runtime state", () => {
		const runtimeState = getPluginHostBridgeRuntimeState();
		expect(leafRef).toBe(runtimeState.sendMessageRef);
		expect(bridgeRef).toBe(leafRef);
	});
});
