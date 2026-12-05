import { expect, it } from "vitest";
import type { DesktopSessionSearchResult } from "@/shared/session-search";
import { pickPreviousSession } from "./previous-session";

function result(path: string, resume = true): DesktopSessionSearchResult {
	return {
		session: {
			id: path,
			path,
			cwd: "/w",
			firstMessage: "",
			modifiedAt: 1,
			access: { readHistory: resume, resume, rename: true, delete: true },
		},
		sourceCwd: "/w",
		sourceKind: "project",
		match: { field: "title", snippet: path },
	};
}

const known = new Map([
	["/a", result("/a")],
	["/b", result("/b")],
	["/locked", result("/locked", false)],
]);
const resolve = (path: string) => known.get(path);

it("goes to the most recent session other than the current one", () => {
	expect(pickPreviousSession(["/a", "/b"], "/a", resolve)?.session.path).toBe("/b");
	expect(pickPreviousSession(["/b", "/a"], "/b", resolve)?.session.path).toBe("/a");
});

it("returns to the most recent session when not looking at one", () => {
	expect(pickPreviousSession(["/a", "/b"], null, resolve)?.session.path).toBe("/a");
});

it("skips sessions it cannot open right away", () => {
	expect(pickPreviousSession(["/a", "/gone", "/locked", "/b"], "/a", resolve)?.session.path).toBe("/b");
	expect(pickPreviousSession(["/a", "/gone"], "/a", resolve)).toBeNull();
});
