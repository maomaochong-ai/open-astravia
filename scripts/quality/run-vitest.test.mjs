import { describe, expect, it } from "vitest";
import { resolveDefaultMaxWorkers, resolveVitestArgs } from "./run-vitest.mjs";

describe("run-vitest default worker cap", () => {
	it("caps local runs to at most 4 workers and scales down on smaller machines", () => {
		expect(resolveDefaultMaxWorkers({}, 12)).toBe(4);
		expect(resolveDefaultMaxWorkers({}, 8)).toBe(4);
		expect(resolveDefaultMaxWorkers({}, 6)).toBe(3);
		expect(resolveDefaultMaxWorkers({}, 4)).toBe(2);
		expect(resolveDefaultMaxWorkers({}, 2)).toBe(1);
		expect(resolveDefaultMaxWorkers({}, 1)).toBe(1);
	});

	it("leaves CI worker configuration untouched so package CI caps still win", () => {
		expect(resolveDefaultMaxWorkers({ CI: "true" }, 12)).toBeUndefined();
		expect(resolveDefaultMaxWorkers({ CI: "1" }, 12)).toBeUndefined();
		expect(resolveDefaultMaxWorkers({ CI: "false" }, 12)).toBe(4);
		expect(resolveDefaultMaxWorkers({ CI: "0" }, 12)).toBe(4);
	});

	it("respects ASTRAVIA_VITEST_MAX_WORKERS overrides including opt-out", () => {
		expect(resolveDefaultMaxWorkers({ ASTRAVIA_VITEST_MAX_WORKERS: "2" }, 12)).toBe(2);
		expect(resolveDefaultMaxWorkers({ CI: "true", ASTRAVIA_VITEST_MAX_WORKERS: "3" }, 12)).toBe(3);
		expect(resolveDefaultMaxWorkers({ ASTRAVIA_VITEST_MAX_WORKERS: "auto" }, 12)).toBeUndefined();
		expect(resolveDefaultMaxWorkers({ ASTRAVIA_VITEST_MAX_WORKERS: "0" }, 12)).toBeUndefined();
		expect(resolveDefaultMaxWorkers({ ASTRAVIA_VITEST_MAX_WORKERS: "invalid" }, 12)).toBe(4);
	});

	it("injects --maxWorkers after leading subcommands and before --run flags", () => {
		expect(resolveVitestArgs(["--run", "src/foo.test.ts"], {}, 12)).toEqual([
			"--maxWorkers=4",
			"--run",
			"src/foo.test.ts",
		]);
		expect(resolveVitestArgs(["run", "src/foo.test.ts"], {}, 12)).toEqual([
			"run",
			"--maxWorkers=4",
			"src/foo.test.ts",
		]);
	});

	it("does not override explicit worker or parallelism flags from the caller", () => {
		expect(resolveVitestArgs(["--run", "--maxWorkers=2", "src/foo.test.ts"], {}, 12)).toEqual([
			"--run",
			"--maxWorkers=2",
			"src/foo.test.ts",
		]);
		expect(resolveVitestArgs(["--run", "--max-workers", "6", "src/foo.test.ts"], {}, 12)).toEqual([
			"--run",
			"--max-workers",
			"6",
			"src/foo.test.ts",
		]);
		expect(resolveVitestArgs(["--run", "--no-file-parallelism", "src/foo.test.ts"], {}, 12)).toEqual([
			"--run",
			"--no-file-parallelism",
			"src/foo.test.ts",
		]);
	});
});
