import { afterEach, describe, expect, it } from "vitest";
import { invalidateGitTabProbe, peekGitTabProbe, probeKey, publishGitTabProbe } from "../src/git/runtime";

/**
 * 探测结论按归一化后的路径记。
 *
 * 同一个目录会以 `C:\repo`（会话侧）与 `C:/repo`（宿主 / git 侧）两种写法到达。用原字符串
 * 做键时，一种写法得到「是仓库」，另一种永远是「没探测过」——标签卡于是进不了候选，
 * `openActivityTab` 也就打不开它。
 */
describe("探测缓存的键", () => {
	afterEach(() => invalidateGitTabProbe());

	it("两种分隔符写法共用同一份结论", () => {
		publishGitTabProbe("C:\\work\\app", "repo");

		expect(peekGitTabProbe("C:/work/app")).toBe("repo");
		expect(invalidateGitTabProbe("C:/work/app"), "作废也要命中同一份").toBeUndefined();
		expect(peekGitTabProbe("C:\\work\\app")).toBeUndefined();
	});

	it("不同目录不会互相顶掉", () => {
		publishGitTabProbe("C:\\work\\a", "repo");
		publishGitTabProbe("C:\\work\\b", "not-repo");

		expect(peekGitTabProbe("C:/work/a")).toBe("repo");
		expect(peekGitTabProbe("C:/work/b")).toBe("not-repo");
	});

	it("远程项目的标识不当作路径改写", () => {
		expect(probeKey("ssh://host-1/srv/app")).toBe("ssh://host-1/srv/app");
	});
});
