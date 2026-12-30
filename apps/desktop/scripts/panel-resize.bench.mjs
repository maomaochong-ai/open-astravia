/**
 * 拖动面板宽度的压测：真实会话、活动面板与分隔条，用真实鼠标事件来回拖，测每帧开销。
 * 用法：node apps/desktop/scripts/panel-resize.bench.mjs [结果.json]
 * 环境变量：ASTRAVIA_BENCH_REF、ASTRAVIA_BENCH_ONLY、ASTRAVIA_BENCH_REPEATS 同蜂巢压测；ASTRAVIA_BENCH_CPU=<倍数> 降低 CPU 速度模拟高负载；
 *   ASTRAVIA_BENCH_VARIANTS=<JSON：名称到样式> 一次构建里对比多份额外样式；ASTRAVIA_BENCH_SHOTS=<目录> 在拖动中途截图；ASTRAVIA_BENCH_TRACE=<目录> 录制 trace。
 * 数字只用于同机对比；无头浏览器不含系统窗口合成的开销。
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { median, round, withBench } from "./render-bench-harness.mjs";

const REPEATS = Number(process.env.ASTRAVIA_BENCH_REPEATS ?? 2);
const CPU = Number(process.env.ASTRAVIA_BENCH_CPU ?? 1);
const DRAG_MS = 1500;
const PERIOD_MS = 1500;
const only = process.env.ASTRAVIA_BENCH_ONLY;
const variants = Object.entries(JSON.parse(process.env.ASTRAVIA_BENCH_VARIANTS ?? '{"":""}'));
const shots = process.env.ASTRAVIA_BENCH_SHOTS;

const SCENARIOS = [
	// 宽窗口：正文始终放得下最大宽度；窄窗口：拖动会让正文换行。
	{ name: "panel/wide", side: "left", width: 1920, travel: -260 },
	{ name: "panel/narrow", side: "left", width: 1440, travel: -260 },
	{ name: "sidebar/wide", side: "right", width: 1920, travel: 180 },
	{ name: "sidebar/narrow", side: "right", width: 1440, travel: 180 },
	{ name: "panel/narrow+push", side: "left", width: 1440, travel: -260, push: true },
].filter(({ name }) => !only || name.includes(only));

await withBench("scripts/panel-resize.bench.tsx", async ({ browser, open, metrics, gpuTime }) => {
	const results = [];
	for (const [scenario, variant, css] of SCENARIOS.flatMap((item) => variants.map(([key, value]) => [item, key, value]))) {
		const samples = [];
		for (let repeat = 0; repeat < REPEATS; repeat++) {
			const { page, session } = await open({ swarm: true });
			await page.setViewportSize({ width: scenario.width, height: 900 });
			if (css) await page.addStyleTag({ content: css });
			await page.waitForTimeout(800);
			// 录 trace 只为归因，数字不和不录的比较。
			const trace = process.env.ASTRAVIA_BENCH_TRACE && repeat === 0;
			if (trace) await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
			const box = await page.locator(`[data-resize-handle="${scenario.side}"]`).first().boundingBox();
			const [x, y] = [box.x + box.width / 2, 450];
			await page.mouse.move(x, y);
			await page.waitForTimeout(500);
			await session.send("Emulation.setCPUThrottlingRate", { rate: CPU });
			const push = scenario.push ? setInterval(() => page.evaluate(() => window.bench.pushView()).catch(() => {}), 100) : 0;
			const [before, gpuBefore] = [await metrics(session), await gpuTime()];
			await page.evaluate(() => window.bench.startFrames());
			await page.mouse.down();
			const start = performance.now();
			let shot = shots && repeat === 0;
			for (let now = 0; now < DRAG_MS; now = performance.now() - start) {
				const phase = (1 - Math.cos((now / PERIOD_MS) * 2 * Math.PI)) / 2;
				await page.mouse.move(x + scenario.travel * phase, y);
				if (shot && now > PERIOD_MS * 0.4) {
					shot = false;
					await page.screenshot({ path: join(resolve(shots), `${scenario.name.replace("/", "-")}.png`) });
				}
			}
			const frames = await page.evaluate(() => window.bench.stopFrames());
			const [after, gpuAfter] = [await metrics(session), await gpuTime()];
			clearInterval(push);
			if (trace) {
				const name = `${scenario.name}-${variant}`.replaceAll("/", "-");
				await writeFile(join(resolve(process.env.ASTRAVIA_BENCH_TRACE), `${name}.trace.json`), await browser.stopTracing());
			}
			await page.mouse.up();
			const perFrame = (key) => ((after[key] - before[key]) * 1000) / frames.frames;
			samples.push({
				...frames,
				task: perFrame("TaskDuration"),
				script: perFrame("ScriptDuration"),
				style: perFrame("RecalcStyleDuration"),
				layout: perFrame("LayoutDuration"),
				gpu: ((gpuAfter - gpuBefore) * 1000) / frames.frames,
			});
			await page.close();
		}
		results.push({
			name: variant ? `${scenario.name} [${variant}]` : scenario.name,
			...Object.fromEntries(Object.keys(samples[0]).map((key) => [key, round(median(samples.map((sample) => sample[key])))])),
		});
	}
	console.log(`CPU 降速 ${CPU} 倍；p50/p95/max 为帧间隔毫秒，task/script/style/layout/gpu 为平均每帧毫秒`);
	console.table(results);
	if (process.argv[2]) {
		await writeFile(resolve(process.argv[2]), `${JSON.stringify({ browser: browser.version(), cpu: CPU, results }, null, 2)}\n`);
	}
});
