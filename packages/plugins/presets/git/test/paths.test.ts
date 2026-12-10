import { describe, expect, it } from "vitest";
import { basename, splitPath } from "../src/git/paths";

describe("splitPath", () => {
	it("拆出所在目录与文件名", () => {
		expect(splitPath("packages/git/src/index.tsx")).toEqual({ dir: "packages/git/src/", name: "index.tsx" });
		expect(splitPath("README.md")).toEqual({ dir: "", name: "README.md" });
	});

	it("带尾斜杠的目录只算最后一段，斜杠留在名字上", () => {
		// git 把未跟踪的嵌套仓库报成 `? .review-base/`：去掉斜杠再取最后一段，
		// 否则名字为空，变更列表里只剩一个图标。
		expect(splitPath(".review-base/")).toEqual({ dir: "", name: ".review-base/" });
		expect(splitPath("nested/review/.review-pr129/")).toEqual({ dir: "nested/review/", name: ".review-pr129/" });
		expect(basename(".review-base/")).toBe(".review-base/");
	});
});
