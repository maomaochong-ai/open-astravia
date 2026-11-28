import { describe, expect, it } from "vitest";
import { buildRemoteCommand, wrapForLoginShell } from "./remote-command.js";

/**
 * 远端登录 shell 不一定是 POSIX：csh/tcsh 会把 `${VAR:-default}`、`export` 之类逐条报错，
 * 而 tcsh 只在 `-l` 是唯一参数时才接受它。这两组断言钉住「交给 sshd 的那一层只用各家族
 * 都认的写法」与「真正跑命令的 shell 已经挑成 sh」。
 */
describe("远端命令与登录 shell", () => {
	it("挑登录 shell 时把 csh 家族换成 /bin/sh", () => {
		const command = buildRemoteCommand("echo hi");
		expect(command).toContain("xcsh | xtcsh) l=/bin/sh");
		expect(command).toContain('exec "$l" -l -c "$1"');
		// 不再把 ${SHELL:-/bin/sh} 直接交给 csh 解释。
		// biome-ignore lint/suspicious/noTemplateCurlyInString: 断言的是远端 shell 文本，不是 JS 模板。
		expect(command).not.toContain("${SHELL:-/bin/sh}");
	});

	it("带 processToken 时同样先挑 shell", () => {
		const command = buildRemoteCommand("npm test", { processToken: "t1" });
		expect(command).toContain("xcsh | xtcsh) l=/bin/sh");
		expect(command).toContain('"$l" -l -c "$1"');
	});

	it("普通单行命令只包一层 /bin/sh -c", () => {
		expect(wrapForLoginShell("ls -a")).toBe("/bin/sh -c 'ls -a'");
	});

	it("含换行或 ! 时改用 printf 还原，避免 csh 的单引号与历史替换", () => {
		const wrapped = wrapForLoginShell("echo one\necho two!");

		expect(wrapped).toContain("printf");
		expect(wrapped).toContain("eval");
		// 换行与 ! 都被写成八进制，格式串里不再有裸换行。
		expect(wrapped).not.toContain("\n");
		expect(wrapped).toContain("\\012");
	});

	it("格式串以 - 开头时转义，免得 printf 当成选项", () => {
		// 必须走 printf 形态才轮得到格式串：单行且无危险字符的命令直接包一层 /bin/sh -c。
		const wrapped = wrapForLoginShell("-x\necho done");
		expect(wrapped).toContain("\\055");
		expect(wrapped).toContain("\\055");
	});
});
