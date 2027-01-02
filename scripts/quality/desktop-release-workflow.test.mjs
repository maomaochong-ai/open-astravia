import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(join(import.meta.dirname, "../../.github/workflows/desktop-release.yml"), "utf8");
const packagedWorkflow = readFileSync(
	join(import.meta.dirname, "../../.github/workflows/desktop-packaged.yml"),
	"utf8",
);
const upgradeWorkflow = readFileSync(
	join(import.meta.dirname, "../../.github/workflows/desktop-upgrade-e2e.yml"),
	"utf8",
);

const require = createRequire(join(import.meta.dirname, "../../apps/desktop/package.json"));
const { parse } = require("yaml");
const jobs = parse(workflow).jobs;
const packagedJobs = parse(packagedWorkflow).jobs;
function actionSteps(name) {
	return parse(readFileSync(join(import.meta.dirname, `../../.github/actions/${name}/action.yml`), "utf8")).runs.steps;
}

describe("Desktop release workflow contracts", () => {
	it("downloads packaging inputs directly instead of restoring Actions caches", () => {
		expect(actionSteps("install-bun-dependencies").some((step) => step.uses?.startsWith("actions/cache"))).toBe(
			false,
		);
		expect(workflow).not.toContain("actions/cache");
		expect(workflow).not.toContain("desktop-download-cache");
		expect(workflow).not.toContain("prepare-desktop-resources");
		for (const job of [jobs.quality, jobs.build]) {
			const setupGo = job.steps.find((step) => step.uses === "actions/setup-go@v5");
			expect(setupGo.with.cache).toBe(false);
		}
	});

	it("publishes each platform's installers as soon as it is built", () => {
		expect(jobs.build.strategy["fail-fast"]).toBe(false);
		expect(Object.keys(jobs)).toEqual([
			"prepare",
			"quality",
			"build",
			"publish-update-metadata",
			"publish-r2",
			"publish-update-channel",
			"publish-website",
			"deploy-website",
			"promote",
		]);
		expect(workflow).not.toContain("release-build-");
		expect(workflow).not.toContain("test:e2e:packaged");
		// 单个平台构建不许等别的平台的产物；清单汇总在 publish-update-metadata 里做。
		expect(JSON.stringify(jobs.build)).not.toContain("download-artifact");
		expect(workflow).not.toContain("merge:updates:mac");
		const buildSteps = jobs.build.steps;
		const index = (name) => buildSteps.findIndex((step) => step.name === name);
		const build = index("Build updater artifacts");
		const verify = index("Verify updater artifacts");
		const rename = index("Name macOS update metadata per architecture");
		const upload = index("Upload updater artifacts");
		const r2 = index("Publish installers to R2 and stage update metadata");
		const github = index("Add installers to GitHub Release");
		expect(build).toBeLessThan(verify);
		expect(verify).toBeLessThan(rename);
		expect(rename).toBeLessThan(upload);
		expect(upload).toBeLessThan(r2);
		expect(r2).toBeLessThan(github);
		expect(buildSteps[upload].with.name).toBe("desktop-$" + "{{ matrix.platform }}");
		expect(buildSteps[verify].if).toContain("runner.os != 'Windows'");
		expect(jobs.build.permissions).toEqual({ contents: "write" });
	});

	// 构建任务只上传安装包与暂存清单；清单上线集中在 desktop-promote（r2 目标）
	// 与 desktop-publish-update-metadata（github 目标）。
	it("never publishes update metadata from a platform build", () => {
		const buildSteps = jobs.build.steps;
		const r2 = buildSteps.find((step) => step.name === "Publish installers to R2 and stage update metadata");
		expect(r2.if).toContain("needs.prepare.outputs.release_target == 'r2'");
		expect(r2.run).toBe("node scripts/publish-update-artifacts-r2.mjs --stage-metadata");
		expect(workflow).not.toContain("publish:updates:r2");
		const github = buildSteps.find((step) => step.name === "Add installers to GitHub Release");
		expect(github.run).toContain("publish-github-installers.mjs --platform desktop");
		expect(github.run).not.toContain(".yml");
		expect(github.run).not.toContain("--draft");
		expect(JSON.stringify(jobs.build)).not.toContain("verify-update-feed");
	});

	// 开源版的更新源是 R2 的 `app/latest*.yml`（由 publish-update-channel 改写并发布），
	// Release 上的清单仍然保留：旧版本客户端和 fork 读的还是 GitHub 资产，缺清单时
	// electron-updater 报 ERR_UPDATER_CHANNEL_FILE_NOT_FOUND，用户点「检查更新」只会看到失败。
	it("attaches merged update metadata to the GitHub Release for the github target", () => {
		const publish = jobs["publish-update-metadata"];
		expect(publish.needs).toEqual(["prepare", "build"]);
		expect(publish.uses).toBe("./.github/workflows/desktop-publish-update-metadata.yml");
		expect(publish.if).toContain("needs.prepare.outputs.should-publish == 'true'");
		expect(publish.if).toContain("needs.prepare.outputs.release_target == 'github'");
		expect(publish.if).toContain("needs.prepare.outputs.channel != 'test'");
		expect(publish.if).not.toContain("always()");
		expect(publish.with.version).toBe("$" + "{{ needs.prepare.outputs.release-version }}");
		// 自动发布直接取当前 run 的产物；run_id 只留给补发历史版本。
		expect(publish.with.run_id).toBeUndefined();
		// workflow_call 只能降不能升：被调 workflow 声明的 scope 必须在这里先授出来。
		expect(publish.permissions).toEqual({ contents: "write", actions: "read" });

		const metadata = parse(
			readFileSync(join(import.meta.dirname, "../../.github/workflows/desktop-publish-update-metadata.yml"), "utf8"),
		);
		expect(Object.keys(metadata.on).sort()).toEqual(["workflow_call", "workflow_dispatch"]);
		for (const trigger of ["workflow_call", "workflow_dispatch"]) {
			expect(metadata.on[trigger].inputs.version.required).toBe(true);
			// run_id 默认空 → 从当前 run 取产物，不走跨 run 的 API 路径。
			expect(metadata.on[trigger].inputs.run_id.default).toBe("");
		}

		const steps = metadata.jobs.publish.steps;
		const position = (name) => steps.findIndex((step) => step.name === name);
		// 下载拆成「当前 run」与「别的 run」两步：只要传了 github-token，download-artifact 就
		// 走跨 run 的 API 路径并把空的 run-id 拼成 NaN（v0.5.79 首发真实踩到：清单没上 Release，
		// 旧版客户端「检查更新」一无所获），所以两条分支必须泾渭分明。
		const download = position("Download updater artifacts (this run)");
		const downloadOtherRun = position("Download updater artifacts (another run)");
		const merge = position("Merge macOS per-architecture metadata");
		const attach = position("Attach update metadata to GitHub Release");
		const verify = position("Verify update feed");
		for (const index of [download, downloadOtherRun, merge, attach, verify]) {
			expect(index).toBeGreaterThanOrEqual(0);
		}
		expect(steps[download].with.pattern).toBe("desktop-*");
		expect(steps[download].with["merge-multiple"]).toBe(true);
		// 自动发布走这条：不传 run-id，也不传 github-token（后者一传就换路径）。
		expect(steps[download].if).toBe("inputs.run_id == ''");
		expect(steps[download].with["run-id"]).toBeUndefined();
		expect(steps[download].with["github-token"]).toBeUndefined();
		// 补发历史版本走另一条：必须显式给 run-id 和 token。
		expect(steps[downloadOtherRun].if).toBe("inputs.run_id != ''");
		expect(steps[downloadOtherRun].with["run-id"]).toBe("$" + "{{ inputs.run_id }}");
		expect(download).toBeLessThan(downloadOtherRun);
		// 只许这两步。留下第三步无 if 的旧写法，自动发布时它会带着 token 和空 run-id 再跑
		// 一遍，把已经在前面成功下载好的产物换成 `Fetching artifact list for workflow run
		// NaN`（v0.5.80 首发就是这样：前一步拿到 4 个产物，后一步让整个 job 失败）。
		const downloadSteps = steps.filter((step) => String(step.uses ?? "").includes("actions/download-artifact"));
		expect(downloadSteps).toHaveLength(2);
		for (const step of downloadSteps) {
			expect(step.if).toBeTruthy();
		}
		expect(steps[downloadOtherRun].if).toBe("inputs.run_id != ''");
		expect(steps[downloadOtherRun].with["run-id"]).toBe("$" + "{{ inputs.run_id }}");
		expect(download).toBeLessThan(downloadOtherRun);
		expect(steps[download].with.pattern).toBe("desktop-*");
		expect(steps[download].with["merge-multiple"]).toBe(true);
		// arm64 与 x64 两份按架构命名的清单不合并，MacUpdater 会在其中一种架构上找不到 ZIP。
		expect(steps[merge].run).toContain("node scripts/merge-mac-update-metadata.mjs");
		expect(downloadOtherRun).toBeLessThan(merge);
		expect(merge).toBeLessThan(attach);
		expect(steps[attach].run).toContain("gh release upload");
		expect(steps[attach].run).toContain("latest*.yml");
		// 写进 Release 不等于用户拿得到：公网复核必须排在最后。
		expect(attach).toBeLessThan(verify);
		expect(steps[verify].run).toBe("node scripts/verify-update-feed.mjs");
		expect(steps[verify].env.ASTRAVIA_UPDATE_PROVIDER).toBe("github");
	});

	// 上线清单会让用户开始收到新版本：全部平台成功后自动调用，也保留手动入口，
	// 并与构建使用同一套 R2 目标解析。
	it("promotes staged update metadata through one reusable workflow", () => {
		const promote = parse(
			readFileSync(join(import.meta.dirname, "../../.github/workflows/desktop-promote.yml"), "utf8"),
		);
		expect(Object.keys(promote.on).sort()).toEqual(["workflow_call", "workflow_dispatch"]);
		for (const trigger of ["workflow_call", "workflow_dispatch"]) {
			expect(promote.on[trigger].inputs.version.required).toBe(true);
			expect(promote.on[trigger].inputs.dry_run.default).toBe(false);
		}
		expect(promote.jobs.promote.concurrency.group).toBe("desktop-promote-$" + "{{ inputs.channel }}");
		const steps = promote.jobs.promote.steps;
		const resolve = steps.find((step) => step.name === "Resolve R2 update target");
		expect(resolve.env.INPUT_RELEASE_TARGET).toBe("r2");
		expect(resolve.env.VAR_RELEASE_CHANNEL).toBe("$" + "{{ vars.ASTRAVIA_RELEASE_CHANNEL }}");
		expect(resolve.run).toContain("resolve-desktop-release-config.mjs --export-env");
		const run = steps.find((step) => step.name === "Promote staged update metadata");
		expect(run.run).toContain("node scripts/promote-update-metadata-r2.mjs");
		expect(run.run).toContain("--dry-run");
		const attach = steps.find((step) => step.name === "Attach promoted metadata to GitHub Release");
		expect(attach.if).toContain("!inputs.dry_run");
		expect(attach.if).toContain("inputs.channel != 'test'");
		expect(JSON.stringify(promote)).not.toContain("github.event.inputs");
	});

	// 官网下载按钮指向 R2 直链，上传、改版本号、部署必须由流水线自己按顺序完成；
	// 任何一步重新变成人工接力，就会重新出现「页面指向上一版」或「点下去 404」。
	it("carries a release from R2 through the website version to the deployed site", () => {
		const r2 = jobs["publish-r2"];
		// R2 必须在 Release 定稿之后拉资产：与 build 同时出发时，最后一个平台的安装包
		// 可能还没传完，下载步拿到 0 个资产就直接失败。
		expect(r2.needs).toEqual(["prepare", "build", "publish-update-metadata"]);
		expect(r2.uses).toBe("./.github/workflows/upload-release-to-r2.yml");
		expect(r2.with.version).toBe("$" + "{{ needs.prepare.outputs.release-version }}");
		expect(r2.secrets).toBe("inherit");
		// 手机端产物在 client-mobile-release 里，桌面这条链只跑自己的构建；也不在测试渠道里跑。
		for (const name of ["publish-r2", "publish-update-channel", "publish-website", "deploy-website"]) {
			expect(jobs[name].if).toContain("needs.prepare.outputs.should-publish == 'true'");
			expect(jobs[name].if).toContain("needs.prepare.outputs.release_target == 'github'");
			expect(jobs[name].if).toContain("needs.prepare.outputs.channel != 'test'");
			expect(jobs[name].if).not.toContain("always()");
		}
		// 同一个 Release 上还有手机端 IPA / APK，桌面只拉自己的格式；这份清单必须与
		// publish-github-installers 的桌面白名单一致，否则新增格式会静默传不上 CDN。
		// 末尾的 *.yml 是更新清单：它引用的安装包与 blockmap 就在同一目录，缺了它这份
		// 镜像就不能单独当更新源用。
		expect(r2.with.patterns).toBe("*.AppImage,*.blockmap,*.deb,*.dmg,*.exe,*.msi,*.rpm,*.yml,*.zip");
		const installerScript = readFileSync(
			join(import.meta.dirname, "../../scripts/release/publish-github-installers.mjs"),
			"utf8",
		);
		const desktopFormats = installerScript.match(/desktop: new Set\(\[([^\]]*)\]\)/)?.[1] ?? "";
		const extensions = desktopFormats.match(/"\.[\w.]+"/g) ?? [];
		expect(extensions.length).toBeGreaterThan(0);
		for (const extension of extensions) {
			expect(r2.with.patterns).toContain(`*${extension.slice(1, -1)}`);
		}
		const channel = jobs["publish-update-channel"];
		// 清单里的产物引用要改写成同目录的相对路径，源只能是已经合并定稿的 Release 清单；
		// 它又要校验引用的安装包已在 R2，所以必须排在 publish-r2 之后。
		expect(channel.needs).toEqual(["prepare", "publish-r2"]);
		expect(channel.steps.map((step) => step.uses).filter(Boolean)).toEqual([
			"actions/checkout@v4",
			"oven-sh/setup-bun@v2",
			"./.github/actions/install-bun-dependencies",
		]);
		const versionRef = "$" + "{RELEASE_VERSION#v}";
		const runnerTemp = "$" + "{RUNNER_TEMP}";
		const download = channel.steps.find((step) => step.name === "Download published update metadata");
		expect(download.run).toContain(`gh release download "v${versionRef}"`);
		expect(download.run).toContain('--pattern "latest*.yml"');
		const publish = channel.steps.find((step) => step.name === "Publish channel manifests");
		expect(publish.run).toBe(
			`node scripts/publish-update-channel-r2.mjs --metadata-dir "${runnerTemp}/update-channel" --expect-version "${versionRef}"`,
		);
		// 官网不能被指向一个还没定稿的版本：官网版本分支等 Release 元数据定稿后即可发布，
		// R2 镜像改为可选项，不再卡住官网。
		const website = jobs["publish-website"];
		expect(website.needs).toEqual(["prepare", "publish-update-metadata"]);
		// R2 镜像由仓库变量显式开启；未开启时开源版直接从 GitHub Release 下载。
		expect(r2.if).toContain("vars.ASTRAVIA_R2_MIRROR_ENABLED == 'true'");
		expect(website.permissions).toEqual({ contents: "write", "pull-requests": "write" });
		expect(website.outputs.ref).toBe("$" + "{{ steps.publish.outputs.ref }}");
		const bump = website.steps.find((step) => step.name?.startsWith("Bump website version"));
		expect(bump.run).toContain("node scripts/release/bump-website-version.mjs --version");
		expect(bump.run).toContain("git push --force origin");
		expect(bump.run).toContain("refs/heads/");
		expect(bump.run).toContain("gh pr create --base dev");
		// 无人值守时不做自动合并：main 的版本号跟进必须由人看过 diff 再结合。
		expect(bump.run).not.toContain("--auto");

		// 上线内容只取 main：版本分支从 dev 派生，dev 落后时会把旧首页发到生产
		// （0.5.77 就因此丢了知识库/定价/FAQ）。部署 ref 必须从 origin/main 派生。
		expect(bump.env.DEPLOY_BRANCH).toBe("release/website-deploy-v$" + "{{ needs.prepare.outputs.release-version }}");
		const deployRef = "$" + "{DEPLOY_BRANCH}";
		const githubOutput = "$" + "{GITHUB_OUTPUT}";
		expect(bump.run).toContain(`git switch -C "${deployRef}" origin/main`);
		expect(bump.run).toContain(`git push --force origin "HEAD:refs/heads/${deployRef}"`);
		expect(bump.run).toContain(`echo "ref=${deployRef}" >> "${githubOutput}"`);
		const deploy = jobs["deploy-website"];
		expect(deploy.needs).toEqual(["prepare", "publish-website"]);
		expect(deploy.uses).toBe("./.github/workflows/deploy-website.yml");
		expect(deploy.with.ref).toBe("$" + "{{ needs.publish-website.outputs.ref }}");
		expect(deploy.secrets).toBe("inherit");
		// workflow_call 只能降不能升：被调 workflow 声明的 scope 必须在这里先授出来，
		// 否则运行一开始就失败。
		expect(deploy.permissions).toEqual({ contents: "read", pages: "write", "id-token": "write" });
	});

	it("exposes the R2 and website workflows as reusable workflows", () => {
		const r2 = parse(
			readFileSync(join(import.meta.dirname, "../../.github/workflows/upload-release-to-r2.yml"), "utf8"),
		);
		expect(r2.on.workflow_call.inputs.version.required).toBe(true);
		expect(r2.on.workflow_call.inputs.prefix.default).toBe("");
		expect(r2.jobs.upload.steps.some((step) => step.name === "Upload assets to R2")).toBe(true);

		const site = parse(readFileSync(join(import.meta.dirname, "../../.github/workflows/deploy-website.yml"), "utf8"));
		expect(site.on.workflow_call.inputs.ref.default).toBe("");
		const checkout = site.jobs.deploy.steps.find((step) => step.uses?.startsWith("actions/checkout"));
		expect(checkout.with.ref).toBe("$" + "{{ inputs.ref || github.ref }}");
	});
	it("mirrors the built site to R2 after the Pages deploy", () => {
		const site = parse(readFileSync(join(import.meta.dirname, "../../.github/workflows/deploy-website.yml"), "utf8"));
		const steps = site.jobs.deploy.steps;
		const index = (name) => steps.findIndex((step) => step.name === name);
		const upload = steps[index("Upload website to R2")];

		// 一次构建两个目标：Pages 仍然是在线域名，R2 是镜像，顺序不能反。
		expect(index("Install & build website")).toBeLessThan(index("Deploy to Cloudflare Pages"));
		expect(index("Deploy to Cloudflare Pages")).toBeLessThan(index("Upload website to R2"));

		// 分档缓存靠三趟 copy：任何一趟都不能删掉另外两趟刚传的对象，
		// 陈旧对象由清单差集单独清，不依赖过滤器的删除语义。
		expect(upload.run).toContain("rclone copy");
		expect(upload.run).not.toContain("rclone sync");
		expect(upload.run).toContain("rclone deletefile");
		expect(upload.run).toContain("comm -23");

		expect(upload.run).toContain("Cache-Control: public, max-age=31536000, immutable");
		expect(upload.run).toContain("Cache-Control: no-cache");
		expect(upload.run).toContain("Cache-Control: public, max-age=3600");
		expect(upload.run).toContain('--include "/assets/**"');

		// 桶名：手动输入的 r2_bucket → 仓库变量 → 下载桶那个 secret。不写死任何桶名：
		// 本仓库拿到的 R2 令牌是单桶授权的，列桶会 403，所以能选的只有下载桶本身。
		const resolve = upload.run.split("\n").find((line) => line.startsWith('BUCKET="'));
		expect(resolve).toContain("INPUT_BUCKET");
		expect(resolve).toContain("VAR_BUCKET");
		expect(resolve).toContain("R2_SHARED_BUCKET");
		expect(resolve.indexOf("INPUT_BUCKET")).toBeLessThan(resolve.indexOf("VAR_BUCKET"));
		expect(resolve.indexOf("VAR_BUCKET")).toBeLessThan(resolve.indexOf("R2_SHARED_BUCKET"));
		expect(resolve).not.toContain("astravia-website");
		expect(upload.env.VAR_BUCKET).toBe("$" + "{{ vars.ASTRAVIA_WEBSITE_R2_BUCKET }}");
		expect(site.on.workflow_dispatch.inputs.r2_bucket.default).toBe("");
		// if: 拿不到 secrets 上下文，所以要先把桶名导到作业级 env，才能用同一个条件门住。
		expect(site.jobs.deploy.env.R2_SHARED_BUCKET).toBe("$" + "{{ secrets.ASTRAVIA_R2_BUCKET }}");

		// 没有可用桶时三个 R2 步骤全跳过，并留一条提示；有桶时任何失败都必须响。
		for (const name of ["Install rclone", "Configure R2 remote", "Upload website to R2"]) {
			expect(steps[index(name)].if).toContain("vars.ASTRAVIA_WEBSITE_R2_BUCKET");
			expect(steps[index(name)].if).toContain("env.R2_SHARED_BUCKET");
		}
		const skip = steps[index("Skip R2 mirror (not configured)")];
		expect(skip.if).toContain("vars.ASTRAVIA_WEBSITE_R2_BUCKET");
		expect(skip.if).toContain("env.R2_SHARED_BUCKET");
		expect(upload.run).toContain("R2 桶");

		// 缺凭据、缺首页、写错桶都要当场失败，而不是给桶留一份残缺的站点。
		// 凭据优先用官网镜像专用令牌，没配才回落到下载桶那套（少发一套令牌）；
		// 回落能不能成立取决于那套令牌的授权范围，失败留给 lsd 报 AccessDenied。
		const configure = steps[index("Configure R2 remote")];
		expect(Object.keys(configure.env)).toEqual([
			"ACCOUNT_ID",
			"SITE_ACCESS_KEY_ID",
			"SITE_SECRET_ACCESS_KEY",
			"DOWNLOAD_ACCESS_KEY_ID",
			"DOWNLOAD_SECRET_ACCESS_KEY",
			"LEGACY_ACCOUNT_ID",
			"LEGACY_ACCESS_KEY_ID",
			"LEGACY_SECRET_ACCESS_KEY",
			"INPUT_BUCKET",
			"VAR_BUCKET",
		]);
		expect(configure.env.SITE_ACCESS_KEY_ID).toContain("secrets.ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID");
		expect(configure.env.SITE_SECRET_ACCESS_KEY).toContain("secrets.ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY");
		expect(configure.env.DOWNLOAD_ACCESS_KEY_ID).toContain("secrets.ASTRAVIA_R2_ACCESS_KEY_ID");
		expect(configure.env.LEGACY_ACCOUNT_ID).toContain("secrets.R2_ACCOUNT_ID");
		expect(configure.env.LEGACY_ACCESS_KEY_ID).toContain("secrets.R2_ACCESS_KEY_ID");
		expect(configure.env.LEGACY_SECRET_ACCESS_KEY).toContain("secrets.R2_SECRET_ACCESS_KEY");
		expect(configure.run).toMatch(/SITE_ACCESS_KEY_ID:-\$\{DOWNLOAD_ACCESS_KEY_ID\}/);
		expect(configure.run).toMatch(/SITE_SECRET_ACCESS_KEY:-\$\{DOWNLOAD_SECRET_ACCESS_KEY\}/);
		expect(configure.run).toContain("bucket_reachable");
		expect(configure.run).toContain("LEGACY_ACCESS_KEY_ID");
		expect(configure.run).toContain("exit 1");

		// 桶是共用的，安装包与插件就挂在同一个根目录下：清理候选只含站点独占的目录，
		// 那三个前缀永不进候选；万一以后有人把白名单改宽了，断言会拦下来。
		expect(upload.env.DOWNLOAD_BUCKET).toBeUndefined();
		expect(upload.run).toContain(
			"MANAGED_RE='^(assets/|community/|download/|fonts/|icons/|images/|mascot/|scene/|[^/]+$)'",
		);
		expect(upload.run).toContain("PROTECTED_RE='^(app|client-mobile|plugins)/'");
		expect(upload.run).toMatch(/grep -E "\$\{MANAGED_RE\}"/);
		expect(upload.run).toMatch(/grep -Eq "\$\{PROTECTED_RE\}" \/tmp\/r2-stale\.txt/);
		// 不带 --files-only 时 lsf 会把目录也列进差集，deletefile 删不掉就直接红。
		expect(upload.run.match(/--recursive --files-only/g)?.length).toBe(2);
		expect(upload.run).toContain('grep -qx "index.html"');
	});

	it("promotes automatically only after every platform build succeeds", () => {
		expect(jobs.promote.needs).toEqual(["prepare", "build"]);
		expect(jobs.promote.uses).toBe("./.github/workflows/desktop-promote.yml");
		expect(jobs.promote.if).toContain("needs.prepare.outputs.should-publish == 'true'");
		expect(jobs.promote.if).toContain("needs.prepare.outputs.release_target == 'r2'");
		expect(jobs.promote.if).toContain("github.event.inputs.auto_promote != 'false'");
		expect(jobs.promote.if).not.toContain("always()");
		expect(jobs.promote.if).not.toContain("failure()");
		expect(jobs.promote.with.version).toBe("$" + "{{ needs.prepare.outputs.release-version }}");
		expect(jobs.promote.with.channel).toBe("$" + "{{ needs.prepare.outputs.channel }}");
		expect(jobs.promote.secrets).toBe("inherit");
		expect(jobs.promote.permissions).toEqual({ contents: "write" });
		expect(parse(workflow).on.workflow_dispatch.inputs.auto_promote.default).toBe(true);
	});

	it("runs quality and packaging tests before the platform matrix", () => {
		expect(workflow).toContain("  quality:");
		expect(workflow).toMatch(/run: bun run check:full\r?\n/);
		expect(workflow).toContain("run: bun run test:quality");
		expect(workflow).toContain("run: bun run verify:desktop:contracts");
		expect(workflow).toContain("run: bun run test:desktop:packaging");
		expect(workflow).toContain("needs: [prepare, quality]");
	});

	it("downloads and verifies the pinned Windows sandbox release before packaging", () => {
		const sandboxSteps = actionSteps("prepare-windows-sandbox");
		expect(sandboxSteps).toHaveLength(1);
		const [download] = sandboxSteps;
		expect(download.env.SANDBOX_REPOSITORY).toBe("maomaochong-ai/codex");
		expect(download.env.SANDBOX_TAG).toMatch(/^astravia-sandbox-v\d+\.\d+\.\d+$/);
		expect(download.env.SANDBOX_COMMIT).toMatch(/^[0-9a-f]{40}$/);
		expect(download.env.SANDBOX_ARCHIVE_SHA256).toMatch(/^[0-9a-f]{64}$/);
		expect(download.run).toContain("SHA-256 mismatch");
		expect(download.run).toContain("$manifest.commit -ne $env:SANDBOX_COMMIT");
		expect(download.run).toContain("--capabilities --json");
		expect(JSON.stringify(sandboxSteps)).not.toMatch(/cargo|rust-toolchain|actions\/checkout/);

		for (const buildSteps of [jobs.build.steps, packagedJobs.smoke.steps]) {
			const sandbox = buildSteps.findIndex((step) => step.uses === "./.github/actions/prepare-windows-sandbox");
			expect(sandbox).toBeGreaterThanOrEqual(0);
			expect(buildSteps[sandbox].if).toBe("runner.os == 'Windows'");
			expect(sandbox).toBeLessThan(buildSteps.findIndex((step) => step.name === "Set up Bun"));
		}
	});

	it("keeps the pull-request packaged E2E matrix cross-platform", () => {
		expect(packagedWorkflow).toContain("runner: windows-latest");
		expect(packagedWorkflow).toContain("runner: macos-latest");
		expect(packagedWorkflow).toContain("runner: ubuntu-latest");
		expect(packagedWorkflow).toContain("bun run test:e2e:packaged");
		expect(packagedWorkflow).toContain("xvfb-run --auto-servernum");
	});

	it("installs Linux bubblewrap build dependencies in packaged and release builds", () => {
		for (const workflowSource of [packagedWorkflow, workflow]) {
			expect(workflowSource).toContain("Install Linux packaging dependencies");
			expect(workflowSource).toContain("if: runner.os == 'Linux'");
			expect(workflowSource).toContain("build-essential libcap-dev meson ninja-build pkg-config xz-utils");
		}
	});

	it("builds Linux without the Electron sandbox in packaged and release builds", () => {
		// 构建期要起 Electron 用 nativeImage 缩应用图标：runner 的 chrome-sandbox
		// 不是 root:4755，且没有显示服务器。两条流水线要同一套处理，否则一条绿一条红。
		for (const workflowSource of [packagedWorkflow, workflow]) {
			expect(workflowSource).toContain('ELECTRON_DISABLE_SANDBOX: "1"');
			expect(workflowSource).toContain("xvfb-run --auto-servernum bun run");
		}
	});

	it("builds and uploads all Linux release formats", () => {
		expect(workflow).toContain("command: dist:linux");
		expect(workflow).toContain("pkg-config xz-utils rpm");
		expect(workflow).toContain("apps/desktop/release/*.AppImage");
		expect(workflow).toContain("apps/desktop/release/*.deb");
		expect(workflow).toContain("apps/desktop/release/*.rpm");
	});

	it("keeps pull-request Linux packaging on the AppImage smoke target", () => {
		expect(packagedWorkflow).toContain("command: dist:linux:test");
		const desktopPackage = JSON.parse(
			readFileSync(join(import.meta.dirname, "../../apps/desktop/package.json"), "utf8"),
		);
		expect(desktopPackage.scripts["dist:linux:test"]).toContain("dist:linux:appimage");
	});

	it("builds and uploads all Windows release formats", () => {
		expect(workflow).toContain("command: dist:win");
		expect(workflow).toContain("apps/desktop/release/*.exe");
		expect(workflow).toContain("apps/desktop/release/*.msi");
		expect(workflow).toContain("apps/desktop/release/*.zip");

		const desktopPackage = JSON.parse(
			readFileSync(join(import.meta.dirname, "../../apps/desktop/package.json"), "utf8"),
		);
		expect(desktopPackage.scripts["dist:win"]).toBe("bun run package:win");
		expect(desktopPackage.scripts["package:win"]).toMatch(/--platform win$/);
	});

	it("keeps pull-request Windows packaging on the unpacked smoke target", () => {
		expect(packagedWorkflow).toContain("build-command: pack:win:test");
		const desktopPackage = JSON.parse(
			readFileSync(join(import.meta.dirname, "../../apps/desktop/package.json"), "utf8"),
		);
		expect(desktopPackage.scripts["pack:win:test"]).toContain("pack:win");
	});

	it("installs the Electron audio runtime required by Ubuntu 24.04", () => {
		const packagedSmokeJob = packagedWorkflow.split("\n  smoke:\n")[1];
		expect(packagedSmokeJob).toBeDefined();
		expect(packagedSmokeJob).toContain("Install Linux Electron runtime dependencies");
		expect(packagedSmokeJob).toContain("libasound2t64");
	});

	it("installs the IM gateway Go toolchain from its module declaration", () => {
		const packagedSmokeJob = packagedWorkflow.split("\n  smoke:\n")[1];
		const releaseBuildJob = workflow.split("\n  build:\n")[1];
		for (const jobSource of [packagedSmokeJob, releaseBuildJob]) {
			expect(jobSource).toBeDefined();
			expect(jobSource).toContain("Set up Go for IM gateway");
			expect(jobSource).toContain("uses: actions/setup-go@v5");
			expect(jobSource).toContain("go-version-file: apps/im-gateway/go.mod");
		}
		expect(packagedSmokeJob).toContain("cache-dependency-path: apps/im-gateway/go.sum");
	});

	it("uses the same publish jobs for tagged stable and dispatched test/stable releases", () => {
		expect(workflow).toContain("build_version:");
		expect(workflow).toContain("should-publish: $" + "{{ steps.config.outputs.should_publish }}");
		expect(workflow).toContain("needs.prepare.outputs.should-publish == 'true'");
		expect(workflow).toContain("'desktop-test'");
		expect(workflow).toContain("environment: $" + "{{");
		expect(workflow).toContain("'desktop-production' }}");
		expect(workflow).toContain("OUTPUT_BUILD_VERSION");
		expect(workflow).toContain("REQUIRE_RELEASE_SIGNATURE");
		expect(workflow).toContain("needs.prepare.outputs.should-publish == 'true'");
		const github = jobs.build.steps.find((step) => step.name === "Add installers to GitHub Release");
		expect(github.env.RELEASE_VERSION).toBe("$" + "{{ needs.prepare.outputs.release-version }}");
	});

	// im-gateway 的 sidecar 由 prepare-pack.js 交叉编译进发布包，但它的 Go 测试
	// 既不在 `bun run check` 里，im-gateway.yml 也不 gate 本流水线。少了这道门禁，
	// 测试失败的 sidecar 会被静默打包发布。
	it("gates the release on the IM gateway Go tests", () => {
		const qualityJob = workflow.slice(workflow.indexOf("\n  quality:"), workflow.indexOf("\n  build:"));
		expect(qualityJob).toContain("go test ./...");
		expect(qualityJob).toContain("working-directory: apps/im-gateway");
		expect(qualityJob).toContain("go-version-file: apps/im-gateway/go.mod");
	});

	it("builds each macOS architecture on a matching hosted runner", () => {
		expect(workflow).toContain("runs-on: $" + "{{ matrix.runner }}");
		expect(workflow).toContain("runner: macos-26\n");
		expect(workflow).toContain("runner: macos-26-intel\n");
		expect(workflow).not.toContain("astravia-mac");
	});

	it("allows enough wall clock for signing and notarizing both macOS architectures", () => {
		const buildJob = workflow.slice(workflow.indexOf("\n  build:"));
		const timeout = Number(buildJob.match(/timeout-minutes: (\d+)/)?.[1]);
		expect(timeout).toBeGreaterThanOrEqual(120);
	});

	// R2 是更新源，GitHub Release 是对外的下载入口和版本说明归档。早先两个发布 job
	// 按 release_target 互斥，商业版发版在 GitHub 上什么都看不到。
	it("publishes a GitHub Release alongside R2 for every non-test channel", () => {
		expect(workflow).toContain("- name: Add installers to GitHub Release");
		expect(workflow).toContain("needs.prepare.outputs.channel != 'test'");
		expect(workflow).not.toContain("needs.prepare.outputs.release_target != 'r2'");
	});

	it("uses the versioned release note as the GitHub Release body", () => {
		expect(workflow).toContain("node scripts/release/release-notes.mjs --check");
		expect(workflow).toContain("node scripts/release/publish-github-installers.mjs");
		expect(workflow).not.toContain("--generate-notes");
		// 正文缺失要在质量阶段就失败，而不是等平台矩阵签名公证跑完。
		const qualityJob = workflow.slice(workflow.indexOf("\n  quality:"), workflow.indexOf("\n  build:"));
		expect(qualityJob).toContain("node scripts/release/release-notes.mjs --check");
	});

	it("provides an isolated test-channel workflow for real install and restart upgrades", () => {
		expect(upgradeWorkflow).toContain("baseline_version:");
		expect(upgradeWorkflow).toContain("candidate_version:");
		expect(upgradeWorkflow).toContain("environment: desktop-test");
		expect(upgradeWorkflow).toContain("bun run test:e2e:upgrade");
		expect(upgradeWorkflow).toContain("xvfb-run --auto-servernum");
		expect(upgradeWorkflow).toContain("upgrade-e2e-diagnostics");
	});
});
