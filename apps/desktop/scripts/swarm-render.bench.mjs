/**
 * 蜂巢模式渲染压测：真实的会话与活动面板组件 + 合成蜂群，在无头 Chromium 里测滚动、推送与切换的开销。
 * 用法：node apps/desktop/scripts/swarm-render.bench.mjs [结果.json]
 * 环境变量：ASTRAVIA_BENCH_PROFILE=<目录> 额外录制 CPU profile；ASTRAVIA_BENCH_ONLY=<场景名片段> 只跑部分场景。
 *   ASTRAVIA_BENCH_REF=<git 版本> 用那个版本的产品源码构建，得到改动前的对照数字。
 * 数字只用于同机对比；无头浏览器不含系统窗口合成的开销。
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { median, round, withBench } from "./render-bench-harness.mjs";

const REPEATS = Number(process.env.ASTRAVIA_BENCH_REPEATS ?? 1);

const SCENARIOS = [
	{ name: "scroll/no-swarm", swarm: false, run: { ms: 3000, scroll: true } },
	{ name: "scroll/overview", swarm: true, mode: "overview", run: { ms: 3000, scroll: true, viewEvery: 250 } },
	{ name: "scroll/board", swarm: true, mode: "board", run: { ms: 3000, scroll: true, viewEvery: 250, postEvery: 2000 } },
	{ name: "still/animations", swarm: true, mode: "overview", run: { ms: 3000, scroll: false } },
	{ name: "still/overview", swarm: true, mode: "overview", run: { ms: 3000, scroll: false, viewEvery: 250 } },
	{ name: "still/board", swarm: true, mode: "board", run: { ms: 3000, scroll: false, viewEvery: 250 } },
	{ name: "still/hive", swarm: true, mode: "hive", run: { ms: 3000, scroll: false, viewEvery: 250 } },
];
const SWITCHES = [
	["mode", "overview", "board"],
	["mode", "board", "overview"],
	["mode", "overview", "hive"],
	["mode", "overview", "landings"],
	["tab", "todo", "swarm"],
];

await withBench("scripts/swarm-render.bench.tsx", async ({ browser, open: openPage, metrics, gpuTime }) => {
	const open = (swarm, mode) =>
		openPage({ swarm }, (page) =>
			page.addInitScript((value) => localStorage.setItem("astravia-swarm-panel-mode", JSON.stringify(value)), mode ?? "overview"),
		);

	const only = process.env.ASTRAVIA_BENCH_ONLY;
	const wanted = (name) => !only || name.includes(only);
	const scenarios = [];
	for (const scenario of SCENARIOS.filter(({ name }) => wanted(name))) {
		const samples = [];
		for (let repeat = 0; repeat < REPEATS; repeat++) {
			const { page, session } = await open(scenario.swarm, scenario.mode);
			const profile = process.env.ASTRAVIA_BENCH_PROFILE && repeat === 0;
			if (profile) {
				await session.send("Profiler.enable");
				await session.send("Profiler.start");
			}
			const [before, gpuBefore] = [await metrics(session), await gpuTime()];
			const frames = await page.evaluate((options) => window.bench.run(options), scenario.run);
			const [after, gpuAfter] = [await metrics(session), await gpuTime()];
			if (profile) {
				const { profile: data } = await session.send("Profiler.stop");
				await writeFile(join(resolve(process.env.ASTRAVIA_BENCH_PROFILE), `${scenario.name.replace("/", "-")}.cpuprofile`), JSON.stringify(data));
			}
			if (process.env.ASTRAVIA_BENCH_PROFILE && repeat === 0) {
				await page.screenshot({ path: join(resolve(process.env.ASTRAVIA_BENCH_PROFILE), `${scenario.name.replace("/", "-")}.png`) });
			}
			const seconds = after.Timestamp - before.Timestamp;
			const percent = (key) => ((after[key] - before[key]) / seconds) * 100;
			samples.push({
				main: percent("TaskDuration"),
				script: percent("ScriptDuration"),
				style: percent("RecalcStyleDuration"),
				layout: percent("LayoutDuration"),
				gpu: ((gpuAfter - gpuBefore) / seconds) * 100,
				...frames,
			});
			await page.close();
		}
		scenarios.push({
			name: scenario.name,
			...Object.fromEntries(Object.keys(samples[0]).map((key) => [key, round(median(samples.map((sample) => sample[key])))])),
		});
	}
	const switches = [];
	if (wanted("switch")) {
		const { page, session } = await open(true, "overview");
		for (const [kind, from, to] of SWITCHES) {
			if (kind === "tab") await page.evaluate(() => window.bench.setMode("board"));
			const times = [];
			const tasks = [];
			for (let repeat = 0; repeat < 8; repeat++) {
				const before = await metrics(session);
				times.push(await page.evaluate(([a, b, c]) => window.bench.interact(a, b, c), [kind, from, to]));
				tasks.push(((await metrics(session)).TaskDuration - before.TaskDuration) * 1000);
			}
			switches.push({ name: `${kind}: ${from} → ${to}`, first: round(times[0]), median: round(median(times)), max: round(Math.max(...times)), roundTripTask: round(median(tasks)) });
		}
		await page.close();
	}
	console.log("持续场景：main/script/style/layout/gpu 为单核百分比；p95/max 为帧间隔毫秒；commitMs 为 React 渲染总毫秒");
	console.table(scenarios);
	console.log("切换：从点击到画出新内容的毫秒数；roundTripTask 为来回一趟的主线程毫秒");
	console.table(switches);
	if (process.argv[2]) {
		await writeFile(resolve(process.argv[2]), `${JSON.stringify({ browser: browser.version(), scenarios, switches }, null, 2)}\n`);
	}
});
