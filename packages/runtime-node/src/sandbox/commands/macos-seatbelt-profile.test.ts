import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMacosSandboxProfile } from "./macos-seatbelt.js";

/**
 * macOS 沙箱档案是纯字符串拼装，与平台无关，可在任何系统上断言。
 * 这里锁住「只放行动作服务那一条通道」：endpoint 文件可读、那一个回环端口可连，
 * 且**不**放宽其它网络与敏感目录。
 */
describe("buildMacosSandboxProfile 的动作服务放行", () => {
	let root: string;
	let cwd: string;
	let tempRoot: string;
	let endpointFile: string;

	beforeAll(async () => {
		// profile 会对路径做 realpath（沙箱规则里必须是真实路径），所以用真实存在的临时目录。
		root = await mkdtemp(join(tmpdir(), "astravia-seatbelt-profile-"));
		cwd = join(root, "project");
		tempRoot = join(root, "sandbox");
		endpointFile = join(root, "action-server.json");
		const { mkdir, writeFile } = await import("node:fs/promises");
		await mkdir(cwd, { recursive: true });
		await mkdir(tempRoot, { recursive: true });
		// profile 会对 tempRoot/home、tempRoot/tmp 也做 realpath：先建出来。
		await mkdir(join(tempRoot, "home"), { recursive: true });
		await mkdir(join(tempRoot, "tmp"), { recursive: true });
		await writeFile(endpointFile, "{}", "utf8");
	});

	afterAll(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("不传动作服务时不出现任何 network 放行", () => {
		const profile = buildMacosSandboxProfile(cwd, tempRoot, undefined);
		expect(profile).not.toContain("network-outbound");
	});

	it("传了就只放行 endpoint 文件与那一个端口", () => {
		const profile = buildMacosSandboxProfile(cwd, tempRoot, undefined, { endpointFile, port: 52987 });

		expect(profile).toContain("network-outbound");
		expect(profile).toContain("localhost:52987");
		// 其它端口不放行：只出现这一条 network 规则。
		expect(profile.match(/network-outbound/g) ?? []).toHaveLength(1);
		expect(profile).toContain("action-server.json");
	});
});
