// @vitest-environment jsdom
import { openSessionFnRef, sessionExecutionModeAtom } from "@shared/store/atoms";
import { toastsAtom } from "@shared/store/toast-atoms";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionOpener } from "../hooks/useSessionOpener";
import { SandboxUnavailableStage, sandboxUnavailableSessionAtom } from "./SandboxUnavailableStage";

const mocks = vi.hoisted(() => ({ navigations: [] as unknown[] }));

vi.mock("react-i18next", () => ({
	initReactI18next: { type: "3rdParty", init: () => undefined },
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => async (target: unknown) => {
		mocks.navigations.push(target);
	},
}));
vi.mock("@shared/lib/committed-paint", () => ({ waitForCommittedPaint: async () => "painted" }));
vi.mock("@domains/project/hooks/useProjects", () => ({
	useProjectActions: () => ({ loadSessions: async () => {}, ensureLocalSession: () => {} }),
}));

const UNAVAILABLE = `Error invoking remote method 'astravia:session:create': DesktopConversationError: Sandbox is unavailable on win32 (probe_command_failed).
path=C:\\Vetta\\codex-windows-sandbox-host.exe
Error: setup refresh failed with status exit code: 1
`;
const store = getDefaultStore();
let createError: string;
let recheck: () => Promise<void>;

beforeEach(() => {
	createError = UNAVAILABLE;
	recheck = async () => undefined;
	mocks.navigations.length = 0;
	vi.stubGlobal("astravia", {
		session: {
			openViewer: async () => {
				throw new Error("no preview");
			},
			create: async () => {
				throw new Error(createError);
			},
		},
		config: { recheckSandbox: () => recheck() },
	});
	store.set(sessionExecutionModeAtom, "sandbox");
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
	cleanup();
	openSessionFnRef.current = null;
	store.set(sandboxUnavailableSessionAtom, null);
	store.set(toastsAtom, []);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function sendFromNewSession(): Promise<unknown[]> {
	const restored: unknown[] = [];
	render(<SandboxUnavailableStage />);
	const { result } = renderHook(() => useSessionOpener());
	await act(async () => {
		await result.current.openSession("/repo", undefined, "sandbox", {
			interactionId: "send-1",
			navigateBeforeCreate: true,
			onCreateError: (error) => restored.push(error),
		});
	});
	return restored;
}

const toastTitles = (): Array<string | undefined> => store.get(toastsAtom).map((toast) => toast.title);

describe("a session blocked by an unavailable sandbox", () => {
	it("explains why the first message was not sent, and switches the new session to full access", async () => {
		const restored = await sendFromNewSession();

		expect(restored).toHaveLength(1);
		expect(mocks.navigations.at(-1)).toEqual({ to: "/new-session", search: { cwd: "%2Frepo" } });
		expect(await screen.findByText("sandboxUnavailable.title")).toBeDefined();
		expect(screen.getByText("sandboxReason.probe_command_failed")).toBeDefined();
		expect(screen.getByText("Error: setup refresh failed with status exit code: 1")).toBeDefined();

		await userEvent.click(screen.getByRole("button", { name: "sandboxUnavailable.useFullAccessOnce" }));

		expect(store.get(sessionExecutionModeAtom)).toBe("full-access");
		expect(screen.queryByText("sandboxUnavailable.title")).toBeNull();
	});

	it("stays open with the latest reason while a recheck still fails, then closes once it works", async () => {
		await sendFromNewSession();
		recheck = async () => {
			throw new Error("Sandbox is unavailable on win32 (temp_root_not_isolated).");
		};
		await userEvent.click(await screen.findByRole("button", { name: "sandboxUnavailable.recheck" }));
		expect(await screen.findByText("sandboxReason.temp_root_not_isolated")).toBeDefined();

		recheck = async () => undefined;
		await userEvent.click(screen.getByRole("button", { name: "sandboxUnavailable.recheck" }));

		await vi.waitFor(() => expect(store.get(sandboxUnavailableSessionAtom)).toBeNull());
		expect(store.get(sessionExecutionModeAtom)).toBe("sandbox");
		expect(toastTitles()).toContain("sandboxUnavailable.recovered");
	});

	it("reopens an existing conversation with full access", async () => {
		render(<SandboxUnavailableStage />);
		const { result } = renderHook(() => useSessionOpener());
		await act(async () => {
			await result.current.openSession("/repo", "/s/a.jsonl");
		});
		const opened: unknown[][] = [];
		openSessionFnRef.current = async (...args) => {
			opened.push(args);
		};

		await userEvent.click(await screen.findByRole("button", { name: "sandboxUnavailable.useFullAccessOnce" }));

		expect(opened).toEqual([["/repo", "/s/a.jsonl", "full-access"]]);
	});

	it("shows any other failure to create a new session instead of silently returning", async () => {
		createError = "disk is full";
		await sendFromNewSession();

		expect(store.get(sandboxUnavailableSessionAtom)).toBeNull();
		expect(store.get(toastsAtom).map((toast) => toast.message)).toEqual(["disk is full"]);
	});
});
