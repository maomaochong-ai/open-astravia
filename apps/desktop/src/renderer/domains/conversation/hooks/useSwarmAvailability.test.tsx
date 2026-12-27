// @vitest-environment jsdom
import { currentScenarioAtom } from "@shared/store/atoms";
import { renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSwarmAvailability } from "./useSwarmAvailability";

function installIpc(options: { enabled?: boolean; sessionAllowed?: boolean }): void {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			runtimeConfiguration: {
				list: vi.fn(async () => ({
					entries: [
						{
							configurationId: "astravia.swarm",
							value: { enabled: options.enabled ?? true },
						},
					],
				})),
			},
			agentSwarm: {
				available: vi.fn(async () => options.sessionAllowed ?? true),
			},
		},
	});
}

beforeEach(() => {
	getDefaultStore().set(currentScenarioAtom, "conversation");
});

afterEach(() => {
	getDefaultStore().set(currentScenarioAtom, null);
});

describe("useSwarmAvailability", () => {
	it("returns no reason when the switch is on and the session allows swarm", async () => {
		installIpc({ enabled: true, sessionAllowed: true });
		const { result } = renderHook(() => useSwarmAvailability("session-1", true));
		await waitFor(() => expect(window.astravia.agentSwarm.available).toHaveBeenCalledWith("session-1"));
		expect(result.current).toBeNull();
	});

	it("reports switched-off when the swarm setting is disabled", async () => {
		installIpc({ enabled: false, sessionAllowed: true });
		const { result } = renderHook(() => useSwarmAvailability("session-1", true));
		await waitFor(() => expect(result.current).toBe("switched-off"));
	});

	it("reports session when the session was created without swarm", async () => {
		installIpc({ enabled: true, sessionAllowed: false });
		const { result } = renderHook(() => useSwarmAvailability("session-1", true));
		await waitFor(() => expect(result.current).toBe("session"));
	});

	it("does not ask the session when no runtime session exists yet", async () => {
		installIpc({ enabled: true, sessionAllowed: false });
		const { result } = renderHook(() => useSwarmAvailability(undefined, true));
		await waitFor(() => expect(window.astravia.runtimeConfiguration.list).toHaveBeenCalled());
		expect(result.current).toBeNull();
		expect(window.astravia.agentSwarm.available).not.toHaveBeenCalled();
	});

	it("reports scenario for non-desktop scenarios", async () => {
		installIpc({ enabled: true, sessionAllowed: true });
		getDefaultStore().set(currentScenarioAtom, "im-claw");
		const { result } = renderHook(() => useSwarmAvailability("session-1", true));
		expect(result.current).toBe("scenario");
	});
});
