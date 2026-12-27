// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const wizardState = vi.hoisted(() => ({ completed: true }));

vi.mock("@domains/setup-wizard", () => ({
	isSetupWizardCompleted: () => wizardState.completed,
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { activeSessionAtom, sessionExecutionModeAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { useExecutionModeMigrationModel } from "./useExecutionModeMigrationModel";

const store = getDefaultStore();

/** 主进程侧的最小替身：配置里的默认值与会话实际模式分开保存，才能看出两者是否一致。 */
function installAstravia(sessionMode: "sandbox" | "full-access") {
	const backend = {
		defaultMode: "full-access",
		sessionMode,
	};
	(window as unknown as { astravia: unknown }).astravia = {
		config: {
			get: async () => ({
				defaultExecutionMode: "full-access",
				executionModeDefaultSource: "legacy-unconfirmed",
				sandbox: { status: "available" },
			}),
			set: async (patch: { defaultExecutionMode: string }) => {
				backend.defaultMode = patch.defaultExecutionMode;
			},
		},
		session: {
			setExecutionMode: async (_sessionId: string, mode: "sandbox" | "full-access") => {
				backend.sessionMode = mode;
			},
		},
	};
	return backend;
}

function openSession(cwd: string, mode: "sandbox" | "full-access") {
	store.set(activeSessionAtom, { cwd, sessionPath: "/sessions/old.jsonl", runtimeId: "runtime-1" });
	store.set(sessionExecutionModeAtom, mode);
}

describe("useExecutionModeMigrationModel", () => {
	beforeEach(() => {
		wizardState.completed = true;
		localStorage.clear();
		store.set(activeSessionAtom, null);
		store.set(sessionExecutionModeAtom, "full-access");
	});

	it("opens for legacy-unconfirmed configs and switches to sandbox on confirm", async () => {
		let saved: unknown;
		const set = vi.fn(async (patch: unknown) => {
			saved = patch;
		});
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({
					defaultExecutionMode: "full-access",
					executionModeDefaultSource: "legacy-unconfirmed",
					sandbox: { status: "available" },
				})),
				set,
			},
		};

		const { result } = renderHook(() => useExecutionModeMigrationModel());
		await waitFor(() => expect(result.current.open).toBe(true));
		expect(result.current.sandboxUnavailableReason).toBeNull();

		await act(async () => {
			await result.current.onChooseSandbox();
		});
		expect(saved).toEqual({ defaultExecutionMode: "sandbox" });
		expect(localStorage.getItem("astravia-session-execution-mode")).toBe("sandbox");
		expect(result.current.open).toBe(false);
	});

	it("surfaces unavailable sandbox reason when sandbox backend is unavailable", async () => {
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({
					defaultExecutionMode: "full-access",
					executionModeDefaultSource: "legacy-unconfirmed",
					sandbox: { status: "unavailable", reason: "binary_not_found" },
				})),
				set: vi.fn(async () => undefined),
			},
		};

		const { result } = renderHook(() => useExecutionModeMigrationModel());
		await waitFor(() => expect(result.current.open).toBe(true));
		expect(result.current.sandboxUnavailableReason).toBe("chat:sandboxReason.binary_not_found");
	});

	it("stays closed when executionModeDefaultSource is user or factory", async () => {
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({
					defaultExecutionMode: "full-access",
					executionModeDefaultSource: "user",
				})),
				set: vi.fn(async () => undefined),
			},
		};

		const { result } = renderHook(() => useExecutionModeMigrationModel());
		await waitFor(() => expect(result.current.open).toBe(false));
	});

	it.each(["sandbox", "full-access"] as const)(
		"leaves an open %s session and its displayed mode alone whatever is chosen",
		async (sessionMode) => {
			for (const choice of ["onChooseSandbox", "onKeepFullAccess"] as const) {
				const backend = installAstravia(sessionMode);
				openSession("/work/app", sessionMode);
				const { result, unmount } = renderHook(() => useExecutionModeMigrationModel());
				await waitFor(() => expect(result.current.open).toBe(true));
				await act(async () => {
					await result.current[choice]();
				});

				expect(backend).toEqual({
					defaultMode: choice === "onChooseSandbox" ? "sandbox" : "full-access",
					sessionMode,
				});
				expect(store.get(sessionExecutionModeAtom)).toBe(sessionMode);
				unmount();
			}
		},
	);
});
