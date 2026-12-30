/**
 * `astravia_design_direction` 的 `style` 动作：用户点名了设计资源里的一套风格时，把它落进这份设计。
 *
 * 与画布「设计资源」入口走同一个 applyDesignSystem（同一份备份、同一个还原入口）。参考
 * 资料放在这份设计自己的 `.snapshots/` 下，而不是项目根的 `design-resources/`：后者会让
 * 同一项目以后的每份设计都默认沿用这套风格，用户只是给这一份点了名。
 */
import type { PluginContext, PluginFsApi } from "@astravia-org/plugin-sdk";
import type { DesignTarget } from "../astravia-design/design-target";
import { applyDesignSystem, buildRestylePrompt, readAppliedSystemId } from "../design-systems/apply";
import { refreshDesignCatalog } from "../design-systems/catalog-sync";
import { matchDesignSystem } from "../design-systems/match";
import { designSystems } from "../design-systems/registry";
import { DirectionError } from "./record";

const REFERENCE_DIR = ".snapshots/style-reference";

const CONTINUE_NOTE =
	"Continue with the normal direction step, carrying the user's words as `intent.mood`. Do not pick another library style in its place.";

export async function applyNamedStyle(
	ctx: PluginContext,
	fs: PluginFsApi,
	target: Pick<DesignTarget, "astraviaDesignPath" | "dirPath">,
	style: unknown,
): Promise<Record<string, unknown>> {
	if (typeof style !== "string" || !style.trim()) {
		throw new DirectionError("Pass `style`: the style name exactly as the user said it.");
	}
	let match = matchDesignSystem(style, designSystems());
	if (!match.system) {
		// 启动后的延迟拉取可能还没到，也可能是刚上架的新风格；缓存还新鲜时这一步不联网。
		await refreshDesignCatalog(ctx);
		match = matchDesignSystem(style, designSystems());
	}
	const { system, near } = match;
	if (!system) {
		if (designSystems().length === 0) {
			return {
				ok: true,
				found: false,
				note: `The style library could not be loaded, so "${style}" was not looked up. Tell the user in one line. ${CONTINUE_NOTE}`,
			};
		}
		return {
			ok: true,
			found: false,
			...(near.length > 0 ? { near: near.map((entry) => entry.name) } : {}),
			note:
				near.length > 0
					? `No library style has that exact name. Call again with a \`near\` name only if it is plainly what the user meant (a typo). Otherwise: ${CONTINUE_NOTE}`
					: `The style library has no "${style}". ${CONTINUE_NOTE}`,
		};
	}

	const { dirPath, astraviaDesignPath } = target;
	const reference = `${dirPath}/${REFERENCE_DIR}/${system.id}`;
	const { writeSystemPack } = await import("../gallery/start-from-system");
	const alreadyApplied = (await readAppliedSystemId(fs, dirPath)) === system.id;
	// 已经是这套就不重复应用：再备份一次会把「应用前」的那份备份覆盖掉，还原就回不去了。
	const result = alreadyApplied ? null : await applyDesignSystem(fs, astraviaDesignPath, system.id);
	const written = await writeSystemPack({ fs, network: ctx.network }, system, reference);
	const demo = written.find((resource) => resource.role === "demo");

	const read = `Read ${dirPath}/DESIGN.md${demo ? ` and ${reference}/${demo.path} (the style applied to a full page: study density, spacing and component shapes, never copy its markup)` : ""}.`;
	const tell = `Tell the user in one line that the "${system.name}" style from the design library is in use.`;
	const next = !result
		? `This design already uses this style; nothing was rewritten. ${read}`
		: result.mode === "direct"
			? `DESIGN.md and theme.css are written; keep both as they are. They replace the direction step: skip deal, propose and choose. Before the first frame: ${read}`
			: `${read}\n\n${buildRestylePrompt(system, result, "en")}`;
	return { ok: true, found: true, style: system.name, note: `${next}\n\n${tell}` };
}
