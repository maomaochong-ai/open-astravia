import { describe, expect, it } from "vitest";
import { isOfficeLockFile } from "../src/git/turnSnapshot";

/** Office 锁文件的判定只有一份，git 快照与文件快照两条采集路径都用它。 */
describe("isOfficeLockFile", () => {
	it.each([
		["~$report.docx", true],
		["docs/~$budget.xlsx", true],
		["~WRL0001.tmp", true],
		["~WRD.tmp", true],
		[".~lock.report.docx#", true],
		["report.docx", false],
		["~notes.tmp", false],
		[".~lock.report.docx", false],
		["src/~$weird.ts", true],
	])("%s → %s", (path, expected) => {
		expect(isOfficeLockFile(path)).toBe(expected);
	});
});
