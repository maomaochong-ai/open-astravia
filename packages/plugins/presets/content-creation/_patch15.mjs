import fs from "node:fs";

function replaceOnce(haystack, needle, replacement, label) {
	const count = haystack.split(needle).length - 1;
	if (count !== 1) throw new Error(`${label}: expected 1 match, got ${count}`);
	return haystack.replace(needle, replacement);
}

// ================= RemakeShotFilmstrip.tsx =================
{
	const file = "src/remake/RemakeShotFilmstrip.tsx";
	let text = fs.readFileSync(file, "utf8");
	text = replaceOnce(
		text,
		`							<span className="rmk-shot-meta">
								<span className="rmk-shot-no">#{index + 1}</span>
							</span>
							<span className="rmk-shot-time">{shot.durationSec}s</span>
							<strong className="rmk-shot-title">{title}</strong>
							{chips.length > 0 ? (
								<span className="flex flex-wrap gap-1">`,
		`							<span className="rmk-shot-meta">
								<span className="rmk-shot-no">#{index + 1}</span>
								<span className="rmk-shot-time">{shot.durationSec}s</span>
							</span>
							<strong className="rmk-shot-title">{title}</strong>
							{chips.length > 0 ? (
								<span className="rmk-shot-chips">`,
		"filmstrip meta/chips",
	);
	fs.writeFileSync(file, text);
}

// ================= RemakeWorkbench.tsx =================
{
	const file = "src/remake/RemakeWorkbench.tsx";
	let text = fs.readFileSync(file, "utf8");
	text = replaceOnce(
		text,
		`import { settingsToModels } from "./remake-settings";`,
		`import { existingAppliedNodeIds } from "./remake-applied-nodes";
import { settingsToModels } from "./remake-settings";`,
		"workbench import",
	);
	text = replaceOnce(
		text,
		`	const prepareGeneration = async () => {
		if (!cwd || appliedNodeIds.length === 0) return;
		try {
			await runtime.prepareRemakeGenerationRun(cwd, appliedNodeIds);
			setExportMessage(t("remake.generate.ready", { count: appliedNodeIds.length }));
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
			setExportMessage(t("remake.error.generate"));
		}
	};`,
		`	const prepareGeneration = async () => {
		if (!cwd || appliedNodeIds.length === 0) return;
		// A stored workflow can outlive its nodes (canvas switched or nodes deleted); preparing
		// with stale ids fails with "node not found", so only live nodes are handed to the run.
		const { nodeIds: existing } = await existingAppliedNodeIds(runtime, cwd, appliedNodeIds);
		if (existing.length === 0) {
			runtime.notify(t("remake.error.staleWorkflow"));
			setExportMessage(t("remake.error.staleWorkflow"));
			return;
		}
		try {
			await runtime.prepareRemakeGenerationRun(cwd, existing);
			setExportMessage(t("remake.generate.ready", { count: existing.length }));
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
			setExportMessage(t("remake.error.generate"));
		}
	};`,
		"workbench prepareGeneration",
	);
	text = replaceOnce(
		text,
		`				{plan && selected ? (
					<section className="min-h-0 min-w-0 space-y-4">`,
		`				{plan && selected ? (
					<section className="rmk-workbench-editor min-h-0 min-w-0">`,
		"workbench editor class",
	);
	fs.writeFileSync(file, text);
}

// ================= RemakeStudioPage.tsx =================
{
	const file = "src/studio/RemakeStudioPage.tsx";
	let text = fs.readFileSync(file, "utf8");
	text = replaceOnce(
		text,
		`import { importSampleWorkflowMedia } from "./sample-media";`,
		`import { importSampleWorkflowMedia } from "./sample-media";
import { existingAppliedNodeIds } from "../remake/remake-applied-nodes";`,
		"studio import",
	);
	text = replaceOnce(
		text,
		`	const prepareActiveRun = async (): Promise<void> => {
		const nodeIds = activeRecord?.workflow?.nodeIds ?? [];
		if (!cwd || nodeIds.length === 0) return;
		try {
			await runtime.prepareRemakeGenerationRun(cwd, nodeIds);
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
		}
	};`,
		`	const prepareActiveRun = async (): Promise<void> => {
		const nodeIds = activeRecord?.workflow?.nodeIds ?? [];
		if (!cwd || nodeIds.length === 0) return;
		// A stored workflow can outlive its nodes (canvas switched or nodes deleted); preparing
		// with stale ids fails with "node not found", so only live nodes are handed to the run.
		const { nodeIds: existing } = await existingAppliedNodeIds(runtime, cwd, nodeIds);
		if (existing.length === 0) {
			runtime.notify(t("remake.error.staleWorkflow"));
			return;
		}
		try {
			await runtime.prepareRemakeGenerationRun(cwd, existing);
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
		}
	};`,
		"studio prepareActiveRun",
	);
	fs.writeFileSync(file, text);
}

// ================= locales =================
{
	const zh = "locales/zh.json";
	let text = fs.readFileSync(zh, "utf8");
	text = replaceOnce(
		text,
		`  "remake.error.save": "保存 Remake 计划失败",`,
		`  "remake.error.save": "保存 Remake 计划失败",
  "remake.error.staleWorkflow": "之前落地的节点已不在当前画布（可能切换了画布或删除了节点），请重新点击「落地到项目图谱」",`,
		"zh stale key",
	);
	fs.writeFileSync(zh, text);

	const en = "locales/en.json";
	text = fs.readFileSync(en, "utf8");
	text = replaceOnce(
		text,
		`  "remake.error.save": "Failed to save Remake plan",`,
		`  "remake.error.save": "Failed to save Remake plan",
  "remake.error.staleWorkflow": "The applied nodes are no longer on the current canvas (the canvas was switched or the nodes were deleted). Apply the plan to the canvas again.",`,
		"en stale key",
	);
	fs.writeFileSync(en, text);
}

// ================= remake-shell.css =================
{
	const file = "src/studio/remake-shell.css";
	const raw = fs.readFileSync(file, "utf8");
	const crlf = raw.includes("\r\n");
	let text = raw.replace(/\r\n/g, "\n");

	text = replaceOnce(
		text,
		`.rmk-strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--od-space-8);
  padding: var(--od-space-2) var(--od-space-2) var(--od-space-10);
}
.rmk-shot {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: var(--od-space-8);
  width: 124px;
  padding: var(--od-space-6);
  border: 1px solid var(--od-border-subtle);
  border-radius: var(--od-radius-lg);
  background: var(--otv-surface-1);
  color: inherit;
  text-align: left;
  transition:
    background-color var(--od-duration-fast) var(--od-ease-out),
    border-color var(--od-duration-fast) var(--od-ease-out);
}
.rmk-strip[data-ratio='16:9'] .rmk-shot {
  width: 208px;
}
.rmk-strip[data-ratio='1:1'] .rmk-shot {
  width: 164px;
}`,
		`.rmk-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
  gap: var(--od-space-8);
  padding: var(--od-space-2) var(--od-space-2) var(--od-space-10);
}
.rmk-shot {
  display: flex;
  flex-direction: column;
  gap: var(--od-space-6);
  min-width: 0;
  padding: var(--od-space-6);
  border: 1px solid var(--od-border-subtle);
  border-radius: var(--od-radius-lg);
  background: var(--otv-surface-1);
  color: inherit;
  text-align: left;
  transition:
    background-color var(--od-duration-fast) var(--od-ease-out),
    border-color var(--od-duration-fast) var(--od-ease-out);
}
.rmk-strip[data-ratio='16:9'] {
  grid-template-columns: repeat(auto-fill, minmax(208px, 1fr));
}
.rmk-strip[data-ratio='1:1'] {
  grid-template-columns: repeat(auto-fill, minmax(164px, 1fr));
}`,
		"strip grid",
	);

	text = replaceOnce(
		text,
		`.rmk-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--od-space-2);
  border-radius: var(--od-radius-md);
  overflow: hidden;
  background: var(--od-neutral-n11);
}
.rmk-thumb {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: var(--rmk-ratio, 0.5625);
  overflow: hidden;
  background: var(--od-neutral-n10);
  color: var(--od-neutral-n8);
}`,
		`.rmk-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--od-space-2);
  width: 100%;
  min-width: 0;
  border-radius: var(--od-radius-md);
  overflow: hidden;
  background: var(--od-neutral-n11);
}
.rmk-thumb {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  aspect-ratio: var(--rmk-ratio, 0.5625);
  overflow: hidden;
  background: var(--od-neutral-n10);
  color: var(--od-neutral-n8);
}`,
		"pair/thumb stretch",
	);

	text = replaceOnce(
		text,
		`.rmk-shot-time {
  padding: 0 var(--od-space-2);
  font-family: var(--otv-font-mono);`,
		`.rmk-shot-time {
  padding: 0;
  font-family: var(--otv-font-mono);`,
		"shot time padding",
	);

	text = replaceOnce(
		text,
		`.rmk-shot-main {
	display: flex;
	flex-direction: column;
	gap: var(--od-space-4);
	width: 100%;
	min-width: 0;
	padding: 0;
	border: 0;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
}`,
		`.rmk-shot-main {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: var(--od-space-6);
	flex: 1 1 auto;
	width: 100%;
	min-width: 0;
	padding: 0;
	border: 0;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
}`,
		"shot main stretch",
	);

	text = replaceOnce(
		text,
		`.rmk-shot-chip {
	display: inline-flex;
	align-items: center;
	max-width: 100%;
	height: 20px;
	padding: 0 6px;
	border-radius: 999px;
	background: var(--otv-inset);
	color: var(--otv-text-3);
	font-size: var(--od-text-xs);
	text-overflow: ellipsis;
	white-space: nowrap;
}`,
		`.rmk-shot-chip {
	display: inline-flex;
	align-items: center;
	max-width: 100%;
	height: 20px;
	padding: 0 6px;
	border-radius: 999px;
	background: var(--otv-inset);
	color: var(--otv-text-3);
	font-size: var(--od-text-xs);
	text-overflow: ellipsis;
	white-space: nowrap;
}
.rmk-shot-chips {
	display: flex;
	flex-wrap: wrap;
	gap: var(--od-space-4);
	min-width: 0;
}`,
		"shot chips",
	);

	text = replaceOnce(
		text,
		`.rmk-shot-add {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 96px;
	min-height: 120px;
	padding: var(--od-space-10);
	border: 1px dashed var(--od-border-strong);
	border-radius: var(--od-radius-lg);
	background: transparent;
	color: var(--otv-text-3);
	font-size: var(--od-text-xs);
	flex-shrink: 0;
}`,
		`.rmk-shot-add {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 0;
	min-height: 120px;
	padding: var(--od-space-10);
	border: 1px dashed var(--od-border-strong);
	border-radius: var(--od-radius-lg);
	background: transparent;
	color: var(--otv-text-3);
	font-size: var(--od-text-xs);
}`,
		"shot add block",
	);

	text = replaceOnce(
		text,
		`@container (max-width: 960px) {
	.rmk-ws-sugs {
		grid-template-columns: minmax(0, 1fr);
	}
	.rmk-ws-shot-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.rmk-stage-phases {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
}
@container (max-width: 640px) {
	.rmk-ws-shot-grid,
	.rmk-stage-phases {
		grid-template-columns: minmax(0, 1fr);
	}
}`,
		`@container (max-width: 960px) {
	.rmk-ws-sugs {
		grid-template-columns: minmax(0, 1fr);
	}
	.rmk-ws-shot-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.rmk-stage-phases {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.rmk-stage-phase {
		padding: var(--od-space-12) var(--od-space-16);
	}
	.rmk-stage-phase:nth-child(odd) {
		padding-left: 0;
		border-left: 0;
	}
	.rmk-stage-phase:nth-child(n + 3) {
		border-top: 1px solid var(--od-border);
	}
}
@container (max-width: 640px) {
	.rmk-ws-shot-grid {
		grid-template-columns: minmax(0, 1fr);
	}
	.rmk-stage-phases {
		grid-template-columns: minmax(0, 1fr);
	}
	.rmk-stage-phase,
	.rmk-stage-phase:nth-child(odd) {
		flex-direction: row;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--od-space-12);
		padding: var(--od-space-10) 0;
		border-left: 0;
	}
	.rmk-stage-phase:nth-child(n + 2) {
		border-top: 1px solid var(--od-border-subtle);
	}
}`,
		"phase borders",
	);

	text = replaceOnce(
		text,
		`.rmk-workbench-main > * + * {
	margin-top: var(--od-space-16);
}
@container (min-width: 960px) {
	.rmk-workbench-main {
		display: grid;
		align-items: start;
		grid-template-columns: 140px minmax(0, 1fr) 260px;
		gap: var(--od-space-16);
	}
	.rmk-workbench-main > * + * {
		margin-top: 0;
	}
}`,
		`.rmk-workbench-main > * + * {
	margin-top: var(--od-space-16);
}
.rmk-workbench-editor {
	display: flex;
	flex-direction: column;
	gap: var(--od-space-16);
	min-width: 0;
	min-height: 0;
}
/* Three distinct panes: plan rail | editor | production/inspector rail. Each pane fills the
 * workbench height and scrolls on its own so short columns no longer float in empty page space. */
@container (min-width: 960px) {
	.rmk-workbench-main {
		display: grid;
		align-items: stretch;
		grid-template-columns: 184px minmax(0, 1fr) clamp(300px, 32%, 420px);
		grid-template-rows: minmax(0, 1fr);
		gap: 0;
		padding: 0;
		overflow: hidden;
	}
	.rmk-workbench-main > * + * {
		margin-top: 0;
	}
	.rmk-workbench-plans {
		min-height: 0;
		overflow-y: auto;
		padding: var(--od-space-16) var(--od-space-12);
		border-right: 1px solid var(--od-border-subtle);
		background: var(--otv-shell-bg);
	}
	.rmk-workbench-editor {
		min-height: 0;
		overflow-y: auto;
		padding: var(--od-space-16);
		background: var(--od-bg);
	}
	.rmk-workbench-side {
		min-height: 0;
		overflow-y: auto;
		padding: var(--od-space-16) var(--od-space-12);
		border-left: 1px solid var(--od-border-subtle);
		background: var(--otv-shell-bg);
	}
}`,
		"workbench panes",
	);

	fs.writeFileSync(file, crlf ? text.replace(/\n/g, "\r\n") : text);
}

console.log("patched 15th pass");
