import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	pruneKoffiNativeBuilds,
	resolveKoffiNativeTriplets,
	resolveMainBundleExternals,
	resolvePackagedNativeDependencies,
} from "./packaged-native-dependencies.mjs";

test("stages the sherpa runtime only on the platforms it is built for", () => {
	const windows = resolvePackagedNativeDependencies(new Set(["win32"]));
	assert.ok(windows.required.includes("sherpa-onnx-win-x64"));
	assert.ok(windows.asarUnpack.includes("node_modules/sherpa-onnx-win-x64/**/*"));

	const mac = resolvePackagedNativeDependencies(new Set(["darwin"]));
	// 两个架构都是 optional：构建机只装得下本机架构那个，staging 允许缺位。
	assert.deepEqual(
		mac.optional.filter((dep) => dep.startsWith("sherpa")),
		["sherpa-onnx-darwin-arm64", "sherpa-onnx-darwin-x64"],
	);
	assert.ok(!mac.required.some((dep) => dep.startsWith("sherpa")));

	const linux = resolvePackagedNativeDependencies(new Set(["linux"]));
	assert.ok(!linux.required.includes("sherpa-onnx-win-x64"));
	assert.ok(!linux.asarUnpack.some((pattern) => pattern.includes("sherpa")));
});

test("omits sherpa from artifacts without the speech feature", () => {
	for (const platform of ["win32", "darwin"]) {
		const result = resolvePackagedNativeDependencies(new Set([platform]), { speechInputEnabled: false });
		assert.ok(!result.required.some((dep) => dep.startsWith("sherpa")));
		assert.ok(!result.optional.some((dep) => dep.startsWith("sherpa")));
		assert.ok(!result.asarUnpack.some((pattern) => pattern.includes("sherpa")));
	}
});

test("keeps darwin-only glass out of Windows and Linux artifacts", () => {
	for (const platform of ["win32", "linux"]) {
		const result = resolvePackagedNativeDependencies(new Set([platform]));
		assert.ok(!result.optional.includes("electron-liquid-glass"));
		assert.ok(!result.required.includes("electron-liquid-glass"));
	}
	const mac = resolvePackagedNativeDependencies(new Set(["darwin"]));
	assert.ok(mac.optional.includes("electron-liquid-glass"));
});

test("stages the node-pty wrapper everywhere and only matching-OS binary packages", () => {
	// 壳是纯 JS、三平台都要；二进制包按 OS 分，串平台就等于把别的系统的 .node 带进产物。
	const byPlatform = {
		darwin: ["@lydell/node-pty-darwin-arm64", "@lydell/node-pty-darwin-x64"],
		win32: ["@lydell/node-pty-win32-x64", "@lydell/node-pty-win32-arm64"],
		linux: ["@lydell/node-pty-linux-x64"],
	};
	const all = Object.values(byPlatform).flat();

	for (const [platform, expected] of Object.entries(byPlatform)) {
		const result = resolvePackagedNativeDependencies(new Set([platform]));
		assert.ok(result.required.includes("@lydell/node-pty"), `${platform} 产物缺少 node-pty 壳`);
		for (const dep of expected) {
			assert.ok(result.optional.includes(dep), `${platform} 产物缺少 ${dep}`);
			assert.ok(result.asarUnpack.includes(`node_modules/${dep}/**/*`), `${dep} 的 pty.node 没有被 unpack`);
		}
		for (const dep of all.filter((name) => !expected.includes(name))) {
			assert.ok(!result.optional.includes(dep), `${platform} 产物带上了别的系统的 ${dep}`);
		}
	}
});

test("stages every dependency the main bundle marks external", () => {
	// staging 漏掉任何一个 external 都是「打包后应用起不来」级别的故障（ws 曾如此），
	// 所以两个消费者必须来自同一份定义。
	const externals = resolveMainBundleExternals();
	const staged = new Set(
		["darwin", "win32", "linux"].flatMap((platform) => {
			const result = resolvePackagedNativeDependencies(new Set([platform]));
			return [...result.required, ...result.optional];
		}),
	);
	for (const dep of externals) {
		assert.ok(staged.has(dep), `${dep} 被标成 external 却没有任何平台会 stage 它`);
	}
});

test("keeps ws in every artifact and koffi only on Windows", () => {
	for (const platform of ["darwin", "win32", "linux"]) {
		const result = resolvePackagedNativeDependencies(new Set([platform]));
		assert.ok(result.required.includes("ws"), `${platform} 产物缺少 ws`);
	}
	assert.ok(resolvePackagedNativeDependencies(new Set(["win32"])).required.includes("koffi"));
	assert.ok(resolvePackagedNativeDependencies(new Set(["win32"])).asarUnpack.includes("node_modules/koffi/**/*"));
	for (const platform of ["darwin", "linux"]) {
		assert.ok(!resolvePackagedNativeDependencies(new Set([platform])).required.includes("koffi"));
	}
});

test("prunes koffi native builds down to the target platform", () => {
	assert.deepEqual(resolveKoffiNativeTriplets(["win32-x64", "darwin-arm64"]), ["win32_x64"]);
	assert.deepEqual(resolveKoffiNativeTriplets(["darwin-arm64", "linux-x64"]), []);

	const pkgDir = mkdtempSync(join(tmpdir(), "astravia-koffi-"));
	try {
		for (const triplet of ["win32_x64", "win32_arm64", "linux_x64", "darwin_arm64"]) {
			mkdirSync(join(pkgDir, "build", "koffi", triplet), { recursive: true });
			writeFileSync(join(pkgDir, "build", "koffi", triplet, "koffi.node"), triplet);
		}

		pruneKoffiNativeBuilds(pkgDir, ["win32-x64", "win32-arm64"]);
		assert.deepEqual(readdirSync(join(pkgDir, "build", "koffi")).sort(), ["win32_arm64", "win32_x64"]);

		pruneKoffiNativeBuilds(pkgDir, ["win32-x64"]);
		assert.deepEqual(readdirSync(join(pkgDir, "build", "koffi")), ["win32_x64"]);
		assert.equal(existsSync(join(pkgDir, "build", "koffi", "win32_x64", "koffi.node")), true);

		// 目标原生模块缺失要构建期失败，而不是静默产出起不来的安装包。
		assert.throws(() => pruneKoffiNativeBuilds(pkgDir, ["win32-arm64"]), /koffi native module missing for win32_arm64/);
	} finally {
		rmSync(pkgDir, { recursive: true, force: true });
	}
});

test("keeps platform-specific packages external regardless of build target", () => {
	// bundle 只构建一份：按平台过滤 external 会把原生模块打进 bundle 直接构建失败。
	const externals = resolveMainBundleExternals();
	assert.ok(externals.includes("koffi"));
	assert.ok(externals.includes("electron-liquid-glass"));
	assert.ok(externals.includes("sherpa-onnx-win-x64"));
	assert.ok(externals.includes("sherpa-onnx-darwin-arm64"));
	assert.ok(!resolveMainBundleExternals({ speechInputEnabled: false }).includes("sherpa-onnx-win-x64"));
});
