import { describe, expect, it } from "vitest";
import { matchDesignPath, normalizeDesignPath, sameDesignPath } from "../src/astravia-design/path-match";

describe("设计路径等价判断", () => {
	it("反斜杠、正斜杠、末尾斜杠与 Windows 盘符大小写都视为同一路径", () => {
		expect(sameDesignPath("C:\\Work\\demo.astd", "c:/work/demo.astd/")).toBe(true);
		expect(normalizeDesignPath("C:\\Work\\demo.astd\\")).toBe("c:/work/demo.astd");
	});

	it("POSIX 路径区分大小写", () => {
		expect(sameDesignPath("/w/Demo.astd", "/w/demo.astd")).toBe(false);
	});

	it("从扫描结果里找回与候选等价的规范条目", () => {
		const found = ["C:/Work/new.astd", "C:/Work/old.astd"];
		expect(matchDesignPath(found, "C:\\Work\\old.astd")).toBe("C:/Work/old.astd");
		expect(matchDesignPath(found, "C:\\Work\\missing.astd")).toBeNull();
		expect(matchDesignPath(found, null)).toBeNull();
	});
});
