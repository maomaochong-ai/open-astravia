import { describe, expect, it } from "vitest";
import { readRegisteredSessionReadRoots, registerSessionReadRoots } from "./session-read-root-registry.js";

describe("session-read-root-registry", () => {
	it("merges providers per session and drops them on unregister", () => {
		const release = registerSessionReadRoots("s1", () => ["/data/a", "/data/b"]);
		const releaseSecond = registerSessionReadRoots("s1", () => ["/data/b", "/data/c"]);

		expect(readRegisteredSessionReadRoots("s1")).toEqual(["/data/a", "/data/b", "/data/c"]);
		expect(readRegisteredSessionReadRoots("other")).toEqual([]);

		release();
		expect(readRegisteredSessionReadRoots("s1")).toEqual(["/data/b", "/data/c"]);
		releaseSecond();
		expect(readRegisteredSessionReadRoots("s1")).toEqual([]);
	});

	it("reads the provider on every call so later setting changes apply", () => {
		let paths = ["/data/a"];
		const release = registerSessionReadRoots("s2", () => paths);
		paths = ["/data/b"];
		expect(readRegisteredSessionReadRoots("s2")).toEqual(["/data/b"]);
		release();
	});
});
