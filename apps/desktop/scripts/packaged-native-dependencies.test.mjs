import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	isForeignPrebuild,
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

test("keeps ws and koffi in every artifact", () => {
	for (const platform of ["darwin", "win32", "linux"]) {
		const result = resolvePackagedNativeDependencies(new Set([platform]));
		assert.ok(result.required.includes("ws"), `${platform} 产物缺少 ws`);
		// 缺了 koffi，手机远程桌面在这个系统上只能看、不能操作。
		assert.ok(result.required.includes("koffi"), `${platform} 产物缺少 koffi`);
		assert.ok(result.asarUnpack.includes("node_modules/koffi/**/*"), `${platform} 的 koffi.node 没有被 unpack`);
	}
});

test("ships only the target system's koffi binaries", () => {
	const mac = new Set(["darwin"]);
	for (const kept of [
		"",
		"index.js",
		"build",
		"build/koffi",
		"build/koffi/darwin_arm64/koffi.node",
		"build\\koffi\\darwin_x64",
	]) {
		assert.equal(isForeignPrebuild("koffi", kept, mac), false, kept);
	}
	for (const dropped of ["build/koffi/win32_x64", "build/koffi/linux_x64/koffi.node", "build\\koffi\\musl_x64"]) {
		assert.equal(isForeignPrebuild("koffi", dropped, mac), true, dropped);
	}

	const windows = new Set(["win32"]);
	assert.equal(isForeignPrebuild("koffi", "build/koffi/win32_arm64/koffi.node", windows), false);
	assert.equal(isForeignPrebuild("koffi", "build/koffi/darwin_arm64/koffi.node", windows), true);
	assert.equal(isForeignPrebuild("koffi", "build/koffi/linux_x64/koffi.node", windows), true);

	const linux = new Set(["linux"]);
	assert.equal(isForeignPrebuild("koffi", "build/koffi/linux_x64/koffi.node", linux), false);
	// musl 与 glibc 都是 linux 目标，Alpine 上也要能用。
	assert.equal(isForeignPrebuild("koffi", "build/koffi/musl_arm64/koffi.node", linux), false);
	assert.equal(isForeignPrebuild("koffi", "build/koffi/win32_x64/koffi.node", linux), true);

	// 没有 prebuild 规则的包不受影响。
	assert.equal(isForeignPrebuild("ws", "build/koffi/win32_x64", mac), false);
});

test("prunes koffi native builds down to the target platform", () => {
	assert.deepEqual(resolveKoffiNativeTriplets(["win32-x64", "darwin-arm64", "linux-arm64"]), [
		"win32_x64",
		"darwin_arm64",
		"linux_arm64",
	]);
	assert.deepEqual(resolveKoffiNativeTriplets(["freebsd-x64"]), []);

	const seed = (pkgDir) => {
		for (const triplet of [
			"win32_x64",
			"win32_arm64",
			"darwin_arm64",
			"darwin_x64",
			"linux_x64",
			"musl_x64",
			"freebsd_x64",
		]) {
			mkdirSync(join(pkgDir, "build", "koffi", triplet), { recursive: true });
			writeFileSync(join(pkgDir, "build", "koffi", triplet, "koffi.node"), triplet);
		}
	};

	const pkgDir = mkdtempSync(join(tmpdir(), "astravia-koffi-"));
	try {
		seed(pkgDir);
		pruneKoffiNativeBuilds(pkgDir, ["win32-x64", "win32-arm64"]);
		assert.deepEqual(readdirSync(join(pkgDir, "build", "koffi")).sort(), ["win32_arm64", "win32_x64"]);

		rmSync(join(pkgDir, "build"), { recursive: true, force: true });
		seed(pkgDir);
		pruneKoffiNativeBuilds(pkgDir, ["darwin-arm64", "linux-x64"]);
		// 按 OS 保留：同 OS 另一架构与 musl 都留下，其他系统的二进制删除。
		assert.deepEqual(readdirSync(join(pkgDir, "build", "koffi")).sort(), [
			"darwin_arm64",
			"darwin_x64",
			"linux_x64",
			"musl_x64",
		]);
		assert.equal(existsSync(join(pkgDir, "build", "koffi", "linux_x64", "koffi.node")), true);

		// 目标原生模块缺失要构建期失败，而不是静默产出起不来的安装包。
		assert.throws(
			() => pruneKoffiNativeBuilds(pkgDir, ["win32-x64"]),
			/koffi native module missing for win32_x64/,
		);

		// build/koffi 整个目录不存在时也不应抛底层 ENOENT，而是给出明确的缺失错误。
		const emptyDir = mkdtempSync(join(tmpdir(), "astravia-koffi-empty-"));
		try {
			pruneKoffiNativeBuilds(emptyDir, []);
			assert.throws(
				() => pruneKoffiNativeBuilds(emptyDir, ["linux-x64"]),
				/koffi native module missing for linux_x64/,
			);
		} finally {
			rmSync(emptyDir, { recursive: true, force: true });
		}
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
