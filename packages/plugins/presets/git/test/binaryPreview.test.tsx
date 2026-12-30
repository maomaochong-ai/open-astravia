// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { HostFilePreviewProvider } from "@astravia-org/theme-ui/file-preview/host-file-preview";
import type { FilePreviewProps } from "@astravia-org/theme-ui/file-preview/host-file-preview";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitChanges } from "../src/components/GitChanges";
import { GitPanel } from "../src/components/GitPanel";
import { setFsApi, setGitCommand, setPanelOpener, setPanelResizer } from "../src/git/runtime";
import { handleConversationEvent, requestReview, resetTurnReviews } from "../src/git/turnReview";

let root = "";
/** Shadow snapshot repositories go to `<home>/.astravia/turn-snapshots`. */
let home = "";

vi.mock("@astravia-org/plugin-sdk", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/plugin-sdk")>();
	return {
		...actual,
		useTranslation: () => ({
			t: (key: string, params?: Record<string, string | number>) =>
				params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(",")})` : key,
			locale: "en",
		}),
		useActiveConversation: () => ({ id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false }),
		useActivityTab: () => ({ cwd: root, active: true }),
	};
});

/** Word documents are zip archives: NUL bytes make git call them binary, and UTF-8 decoding mangles them. */
const DRAFT = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0xff, 0x80]);
const FINAL = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x02, 0xfe, 0xc3]);
const OLD_FORM = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x09, 0x00]);

const bytesOf = (data: Buffer | Uint8Array): string => [...data].join(",");
const git = (...args: string[]): string =>
	execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function fixtureCommand(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			if (options?.cwd !== root) throw new Error("Fixture command escaped the project directory");
			try {
				const stdout = execFileSync("git", args, {
					cwd: root,
					env: {
						...process.env,
						HOME: home,
						GIT_CONFIG_NOSYSTEM: "1",
						GIT_ATTR_NOSYSTEM: "1",
						...options.env,
					},
					stdio: ["ignore", "pipe", "pipe"],
				});
				return { exitCode: 0, stdout: stdout.toString(options.stdoutEncoding ?? "utf8"), stderr: "" };
			} catch (error) {
				const failed = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
				return { exitCode: failed.status ?? 1, stdout: String(failed.stdout ?? ""), stderr: String(failed.stderr ?? "") };
			}
		},
	};
}

/** Stands in for the host's previewer: shows which file and which bytes it was handed. */
function FakeHostPreview({ name, data }: FilePreviewProps): JSX.Element {
	return <p data-testid="file-preview">{`${name}:${bytesOf(data as Uint8Array)}`}</p>;
}

function renderWithHost(node: ReactElement): void {
	render(<HostFilePreviewProvider renderer={FakeHostPreview}>{node}</HostFilePreviewProvider>);
}

const shown = async (): Promise<string> => (await screen.findByTestId("file-preview")).textContent ?? "";

beforeEach(() => {
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	Element.prototype.scrollIntoView = vi.fn();
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 600));
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
	for (const name of ["ResizeObserver", "IntersectionObserver"]) {
		vi.stubGlobal(
			name,
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		);
	}
	setPanelResizer(() => {});
	setPanelOpener(() => {});
	root = realpathSync(mkdtempSync(join(tmpdir(), "astravia-git-binary-preview-")));
	home = realpathSync(mkdtempSync(join(tmpdir(), "astravia-git-binary-home-")));
	setGitCommand(fixtureCommand());
	setFsApi({
		readBinaryFile: async (path: string) => {
			const data = readFileSync(path);
			return { data: data.toString("base64"), mimeType: "application/octet-stream", size: data.length };
		},
	} as unknown as PluginFsApi);
	resetTurnReviews();
});

afterEach(() => {
	cleanup();
	resetTurnReviews();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	rmSync(root, { recursive: true, force: true });
	rmSync(home, { recursive: true, force: true });
});

describe("previewing documents git cannot diff as text", () => {
	it("shows a document the agent rewrote in a plain folder, after and before the turn", async () => {
		// A folder of Word documents, not a Git repository.
		writeFileSync(join(root, "验收报告.docx"), DRAFT);
		writeFileSync(join(root, "旧表格.docx"), OLD_FORM);
		await handleConversationEvent({
			type: "conversation-changed",
			conversation: { id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false },
		});
		await handleConversationEvent({ type: "turn-start" });
		writeFileSync(join(root, "验收报告.docx"), FINAL);
		unlinkSync(join(root, "旧表格.docx"));
		await handleConversationEvent({ type: "turn-end", stopReason: "stop" });

		requestReview("s1", "验收报告.docx");
		renderWithHost(<GitPanel />);

		expect(await shown()).toBe(`验收报告.docx:${bytesOf(FINAL)}`);
		expect(screen.queryByText("diff.binary")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "binaryPreview.before" }));
		expect(await shown()).toBe(`验收报告.docx:${bytesOf(DRAFT)}`);

		// A deleted document only has its old content, and says so.
		fireEvent.click(screen.getByRole("button", { name: /旧表格\.docx/ }));
		const deleted = within(document.querySelector('[data-diff-key="旧表格.docx"]') as HTMLElement);
		expect(await deleted.findByText("binaryPreview.deletedHint")).toBeTruthy();
		expect((await deleted.findByTestId("file-preview")).textContent).toBe(`旧表格.docx:${bytesOf(OLD_FORM)}`);
		expect(deleted.queryByRole("button", { name: "binaryPreview.after" })).toBeNull();
	});

	it("shows an unstaged document from disk against the version in the index", async () => {
		git("init", "-b", "main");
		writeFileSync(join(root, "report.docx"), DRAFT);
		git("add", "report.docx");
		writeFileSync(join(root, "report.docx"), FINAL);

		renderWithHost(
			<GitChanges
				root={root}
				groups={{ conflict: [], staged: [], unstaged: [{ path: "report.docx", code: "M" }] }}
				onOpenGraph={() => {}}
			/>,
		);

		expect(await shown()).toBe(`report.docx:${bytesOf(FINAL)}`);
		fireEvent.click(screen.getByRole("button", { name: "binaryPreview.before" }));
		expect(await shown()).toBe(`report.docx:${bytesOf(DRAFT)}`);
	});
});
