import type {
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
} from "@astravia-org/plugin-sdk";
import type { ElementQuery, SelectedElementPayload } from "./canvas/bridge-client";
import {
	type CanvasController,
	getCanvasController,
	markEngineUsed,
	setPendingDesignPath,
} from "./canvas/design-runtime";
import { openCanvasTab } from "./canvas/open-canvas-tab";
import { SCREENSHOT_TOOL_NAME, screenshotCardDescriptor } from "./cards/screenshot-card";
import { ENGINE_PROVIDED_PACKAGES } from "./engine/engine-constants";
import type { DesignNote, NotesFile } from "./notes/types";
import { dataUrlBase64Payload } from "./shared/binary";
import { CANVAS_TAB_ID } from "./tab-ids";
import type { SourceIssue } from "./astravia-design/check-sources";
import { addDesignPath, setDesignPresence } from "./astravia-design/design-presence";
import {
	DESIGN_PARAMETER,
	type DesignTarget,
	type DesignToolSession,
	describeCaptureFailure,
	frameErrorOf,
	HEADLESS_CAPTURE_UNSUPPORTED,
	isSessionInView,
	readNotesFile,
	rememberSessionDesign,
	resolveDesignTarget,
	resolveAstraviaDesignPathForSession,
	withDesignPort,
} from "./astravia-design/design-target";
import { frameRadius } from "./astravia-design/manifest-types";
import type { RenderVerificationSummary, ScreenshotSelectionInput } from "./astravia-design/render-verification";
import type { SizeCategoryId } from "./astravia-design/size-presets";
import { DESIGN_ONLY_TOOLS } from "./astravia-design/tool-gate";

const SCOPE_USE = ["project", "conversation"] as const;
/** 与画布位图队列同一档（canvas/frame-raster.ts）：模型看的图不该比画布上的糊。 */
const SCREENSHOT_JPEG_QUALITY = 0.92;

/**
 * 轻量的工具描述/schema 常量：与 creed.ts / direction/* 的源定义保持一致，
 * 避免同步入口为了注册工具描述把 130+ KB 的 direction / creed / materials / assets 代码
 * 在冷启动阶段全部求值。实际执行时动态 import 对应模块。
 */
const PRODUCT_TYPES_SYNC = ["mobile", "desktop", "watch", "landing", "slide", "poster"] as const;
const PRODUCT_SIZE_SUMMARY_SYNC =
	"mobile 390x844, desktop 1440x900, watch 208x248, landing 1440x2400, slide 1920x1080, poster 1080x1440";
const SIZE_CATEGORY_IDS_SYNC = ["phone", "desktop", "watch", "paper", "ipad"] as const;
const STATUS_BAR_SETTINGS_SYNC = ["island", "notch", "flat", "none"] as const;
const INTERACTION_MODES_SYNC = ["mobile", "desktop", "other"] as const;

const CREED_LINE =
	"Core principles — they outrank the style defaults; only the user's words outrank them (if the user asks for or clearly implies the opposite, follow the user and say in one line which one you broke): 1 one thing seen first · 2 space and alignment, not lines and boxes · 3 held objects with light, grain and an edge · 4 built from what only this product has · 5 real data, pictures and words · 6 one bold move, the rest quiet · 7 type with character and a real size step · 8 colour with a source.";

const PAGE_SECTORS_ENUM = [
	"saas",
	"dev-tool",
	"ai-product",
	"consumer-app",
	"finance",
	"agency",
	"studio-portfolio",
	"personal-portfolio",
	"ecommerce",
	"physical-product",
	"fashion",
	"hospitality",
	"restaurant",
	"real-estate",
	"architecture",
	"event",
	"health",
	"education",
	"nonprofit",
	"culture",
	"music",
	"other",
] as const;

const PAGE_TONES_ENUM = ["quiet", "bold", "warm", "technical", "playful", "luxury", "editorial"] as const;
const ASSETS_ENUM = ["photography", "product-photo", "product-ui", "illustration"] as const;
const BOLDNESS_ENUM = ["restrained", "expressive", "bold"] as const;
const TYPE_CLASSES_ENUM = [
	"grotesk-tight",
	"grotesk-light",
	"geometric",
	"rounded-friendly",
	"condensed-heavy",
	"extended-heavy",
	"heavy-black",
	"serif-display",
	"serif-light-large",
	"serif-text",
	"slab",
	"mono",
] as const;
const SHELLS_ENUM = ["sidebar", "topbar", "bottom-tabs", "full-bleed", "split", "rail"] as const;
const DEVICES_ENUM = ["gradient", "shadow", "glass", "texture", "mono", "third-face", "tracked-caps"] as const;
const SEARCH_SOURCES_ENUM = ["photos", "openverse", "wikimedia", "nasa"] as const;

const PREFERENCES_SCHEMA_SYNC = {
	type: "array",
	items: {
		type: "object",
		properties: {
			question: { type: "string", description: "The question you asked, in the user's language." },
			answer: { type: "string", description: "The user's answer, in their words." },
		},
		required: ["question", "answer"],
		additionalProperties: false,
	},
	description:
		"Questions you already asked the user and their answers (anything beyond the look question). Recorded in the design and treated as binding; later screens do not ask them again.",
} as const;

const INTENT_SCHEMA_SYNC = {
	type: "object",
	properties: {
		mood: { type: "string", description: "The look or feel the user named, or a product/site they referenced, in their words." },
		colour: { type: "string", description: "Colour the user named (dark, warm, a brand hex), in their words." },
		emphasis: { type: "string", description: "What the user said should come first (posters, dense info…)." },
		brand: { type: "string", description: "An existing brand the user named (e.g. Emby)." },
		boldness: {
			type: "string",
			enum: [...BOLDNESS_ENUM],
			description:
				"How daring the design should be, from the user's words or their answer: restrained (quiet, professional), expressive (character, depth, colour), bold (memorable, striking). Leave out when the user said nothing about it.",
		},
		goAhead: { type: "boolean", description: "True when the user said to just go ahead without questions." },
		preferences: PREFERENCES_SCHEMA_SYNC,
	},
	additionalProperties: false,
	description:
		"The user's design intent — fill only what the user actually said or answered; leave the rest out. Without a stated look, `ask` comes back with the look question.",
} as const;

const PROPOSAL_SCHEMA_SYNC = {
	type: "array",
	minItems: 3,
	maxItems: 3,
	items: {
		type: "object",
		properties: {
			id: { type: "string", description: "kebab-case." },
			name: { type: "string", description: "A short name the user can read, in their language." },
			idea: { type: "string", description: '"On these screens, <something only this product has> becomes <the device>."' },
			departs: { type: "string", description: "What this changes from `obvious`, and why." },
			theme: { type: "string", enum: ["light", "dark"] },
			colours: {
				type: "object",
				properties: {
					ground: { type: "string" },
					panel: { type: "string" },
					text: { type: "string" },
					muted: { type: "string" },
					accent: { type: "string" },
					onAccent: { type: "string" },
					extra: { type: "object", additionalProperties: { type: "string" }, description: "Further tokens this direction needs, name → hex." },
				},
				description: "Hex colours. Omit when the brand keeps the palette.",
			},
			type: {
				type: "object",
				properties: {
					display: { type: "string" },
					text: { type: "string" },
					class: { type: "string", enum: [...TYPE_CLASSES_ENUM] },
				},
				description: "Font families (installable ones) and the display face's class. Omit when the brand keeps the type.",
			},
			layout: {
				type: "string",
				description:
					"The first screen: what is largest, where it sits, how people move between screens. On a phone, name the navigation form too (floating dock, growing active tab, words only, centre action, the bar as content…), never the stock five-icon tab bar.",
			},
			radius: { type: "number", description: "The one corner radius in px." },
			shell: {
				type: "string",
				enum: [...SHELLS_ENUM],
				description: "How navigation and content are put together. Required for a bold design; the three options differ.",
			},
			breaks: {
				type: "string",
				description: "The one default rule this option deliberately breaks, and why. Required for a bold design.",
			},
			devices: {
				type: "array",
				items: {
					type: "object",
					properties: { device: { type: "string", enum: [...DEVICES_ENUM] }, reason: { type: "string" } },
					required: ["device", "reason"],
				},
			},
		},
		required: ["id", "name", "idea", "departs", "theme", "layout"],
	},
	description: "propose: your three app directions.",
} as const;

interface CreateInput {
	name?: string;
	product?: string;
	frameSize?: { width: number; height: number };
	statusBar?: string;
	interaction?: string;
	brief?: string;
	sector?: string;
	screens?: string[];
	keep?: string[];
	have?: string[];
	intent?: unknown;
}

type ScreenshotInput = ScreenshotSelectionInput & { design?: string };

/**
 * 延迟加载外部工具模块的 handler：启动期只注册轻量元数据，首次被 agent 调用时
 * 再动态 import 对应模块并捕获其真实 handler（不重复实现任何业务逻辑）。
 */
function lazyToolHandler<TInput>(
	ctx: PluginContext,
	toolName: string,
	loadRegister: (captureCtx: PluginContext) => Promise<void>,
): PluginAgentToolHandler<TInput> {
	let cached: Promise<PluginAgentToolHandler<TInput>> | null = null;
	const load = (): Promise<PluginAgentToolHandler<TInput>> => {
		if (cached) return cached;
		cached = (async () => {
			let captured: PluginAgentToolHandler<TInput> | null = null;
			const captureCtx: PluginContext = {
				...ctx,
				agent: {
					...ctx.agent,
					registerTool<T = unknown>(registration: PluginAgentToolRegistration<T>) {
						if (registration.name === toolName) {
							captured = registration.handler as unknown as PluginAgentToolHandler<TInput>;
						}
						return { dispose: () => {} };
					},
				},
			};
			await loadRegister(captureCtx);
			if (!captured) throw new Error(`Lazy tool handler not found: ${toolName}`);
			return captured;
		})().catch((error: unknown) => {
			cached = null;
			throw error;
		});
		return cached;
	};
	return async (context) => {
		const handler = await load();
		return handler(context);
	};
}

/** 建稿结果会催着走发牌流程，用户点了名的风格要在同一处给出岔路，否则模型只照着催的那句做。 */
const NAMED_STYLE_FIRST =
	'Most requests name no style: adjectives ("极简", "premium", "dark") and products mentioned for another reason ("syncs to Notion", "for Shopify sellers") do not count. Only when the user asked for the look of a named style ("in the Linear style", "玻璃拟态风格", "涂鸦风格"), call astravia_design_direction action "style" with that name and skip the rest unless it misses. In every other case: ';

/** astravia_design_create 结果开头那句「先做什么」：没有方向就不许开画。 */
function firstStep(dealt: { ask: readonly unknown[] } | null, awaitingProposal: boolean): string {
	if (awaitingProposal) {
		return NAMED_STYLE_FIRST + "FIRST propose three directions with astravia_design_direction action \"propose\" as `direction.propose` describes, ask the user to pick when the result carries `ask`, choose, and apply its sheet — no frame before that. ";
	}
	if (!dealt) return "";
	const step = dealt.ask.length > 0
		? "FIRST ask the user `direction.ask`, then choose with astravia_design_direction and apply its sheet — no frame before that. "
		: "FIRST choose one of `direction.options` with astravia_design_direction and apply its sheet — no frame before that. ";
	return NAMED_STYLE_FIRST + step;
}

/**
 * 这份设计当前的复用面：公共外壳与已有组件。
 *
 * 存在的理由很具体：agent 是一屏一屏往下写的，写第三屏时早已看不见第一屏写过
 * 什么，于是每个 frame 里各抄一份导航栏。把它随 astravia_design_status 一起端到眼前，比在
 * skill 文档里多写一段更管用——工具返回是每次都会读的。
 */
async function inspectSharedShell(
	fs: PluginContext["fs"],
	dirPath: string,
): Promise<{ layout: string | null; components: string[] }> {
	const [layout, components] = await Promise.all([
		fs
			.readFile(`${dirPath}/frames/_layout.tsx`)
			.then(() => "frames/_layout.tsx")
			.catch(() => null),
		fs
			.readDir(`${dirPath}/components`)
			.then((entries) =>
				entries.filter((entry) => !entry.isDirectory && entry.name.endsWith(".tsx")).map((entry) => entry.name),
			)
			.catch(() => []),
	]);
	return { layout, components };
}

/**
 * astravia_design_status 的一句话提示。按「此刻最该做的一件事」给，不叠加——三条并列的建议
 * 等于没有重点。
 */
function statusNote(
	shell: { layout: string | null; components: string[] } | null,
	issues: readonly SourceIssue[],
	frameCount: number,
	renderVerification: RenderVerificationSummary,
	syntaxRule: string,
): string {
	const syntaxCount = issues.filter((issue) => issue.rule === syntaxRule).length;
	if (syntaxCount > 0) {
		// 语法错是硬阻塞（那一帧根本没在渲染），不能和风格违规并列。
		return `${syntaxCount} file(s) do not parse — the canvas cannot build them, so those frames are frozen on their last good rendering. Fix these first, with a targeted edit at the reported line rather than a full rewrite.`;
	}
	if (issues.length > 0) {
		return `${issues.length} issue(s) found by deterministic source checks. Fix them with a targeted edit before reporting back; each message names the rule and the reference to read.`;
	}
	if (renderVerification.status === "stale") {
		return `The latest rendered verification is stale for: ${renderVerification.staleFrames.join(", ")}. Those sources changed after capture; verify the touched frames again, preferably in one screenshot batch.`;
	}
	if (renderVerification.status === "issues") {
		return `Rendered verification still has measured issues in: ${renderVerification.issueFrames.map((entry) => entry.frame).join(", ")}. If the same image and issue repeat twice, stop blind edits and report the stalled checker result.`;
	}
	if (renderVerification.status === "not-run" || renderVerification.status === "partial") {
		return `Rendered verification is ${renderVerification.status}; unverified frames: ${renderVerification.unverifiedFrames.join(", ") || "(none)"}. Capture the frames you changed in one batch and read the returned overview once.`;
	}
	if (frameCount > 1 && shell && !shell.layout && shell.components.length === 0) {
		return "Multiple screens but NO shared UI yet. If they share a nav bar / sidebar / tab bar, extract it into components/ (or frames/_layout.tsx when it must survive navigation) rather than repeating it per frame. The structure checklist is in the astravia-ui-design skill, under Workflow.";
	}
	if (shell && (shell.layout || shell.components.length > 0)) {
		return "This design already has shared UI (see `sharedShell`) — reuse it instead of writing a second copy.";
	}
	return "Design ready.";
}

export function registerDesignTools(ctx: PluginContext): void {
	ctx.agent.registerTool<CreateInput>({
		id: "astravia-design-create",
		name: "astravia_design_create",
		label: "%tool.astravia_design_create%",
		// 工具描述每轮都在系统提示里，所以只留「做什么 + 去哪拿规则」。规则本身归
		// skill 正文（已验证 invoke_skill 能送达），在这里复述一遍是双份 token。
		// 反向触发段（Do NOT / Only for）是误调防线的第一层：这个工具会在用户工作区
		// 里建一整棵目录，模型在「写个页面」这种指令上最容易把它当成实现路径。
		description:
			"Create a new Astravia UI Design document (a `<name>.astd/` directory holding design.json + sources) in the current workspace and open it on the design canvas. Requires the product type (or an explicit frame size) — that is what the design defaults to, so decide it from the user's request BEFORE calling. Each frames/<id>.tsx is one canvas frame AND one route — invoke the astravia-ui-design skill for the rules before writing any of them (its first steps — inventory the subject, ask what the user left open — come before this call, so load it first). " +
			CREED_LINE +
			" For a landing page or app screens also pass `brief` (and `sector` for a landing page): a landing page gets three art directions dealt to choose from with astravia_design_direction; app screens get the brief for proposing three directions of your own there.\nDo NOT use when the user is writing or modifying code in an existing codebase — implement the page directly in that repo's own framework instead.\nOnly for standalone visual exploration decoupled from any codebase, when the user asked for a design/mockup rather than working code.",
		parameters: {
			type: "object",
			properties: {
				name: {
					type: "string",
					description: "Design document name (kebab-case preferred), e.g. `login-app`.",
				},
				product: {
					type: "string",
					enum: [...PRODUCT_TYPES_SYNC],
					description: `What is being designed — sets this design's default frame size (${PRODUCT_SIZE_SUMMARY_SYNC}). Take it from the user's request in whatever language they wrote it: a phone app is \`mobile\`, an Apple Watch app is \`watch\`, an admin console or dashboard is \`desktop\`. Anything else (infographic, A4 print, a square social post) goes through \`frameSize\` instead.`,
				},
				frameSize: {
					type: "object",
					properties: {
						width: { type: "number" },
						height: { type: "number" },
					},
					required: ["width", "height"],
					additionalProperties: false,
					description:
						"Explicit default size in PIXELS, for whatever `product` cannot express — the user named a size (`800x800`), or a physical format you convert yourself (A4 at 96dpi is 794x1123, at 300dpi 2480x3508). For a NAMED device (iPhone 17, iPad Pro 13, Apple Watch 46mm) call `astravia_design_sizes` and pass its width/height here. Wins over `product` when both are given.",
				},
				statusBar: {
					type: "string",
					enum: [...STATUS_BAR_SETTINGS_SYNC],
					description:
						"mobile only: the iOS status bar every screen carries. Omit it unless the user said otherwise — the default is `island` (Dynamic Island). `notch` when they ask for a notch, `flat` when they want a status bar with no notch or island, `none` when they do not want a status bar at all. Stored with the design, so later screens keep it.",
				},
				interaction: {
					type: "string",
					enum: [...INTERACTION_MODES_SYNC],
					description:
						"Which kind of device the user will try this design on in interaction mode: `mobile` gets a phone body and touch gestures, `desktop` and `other` show the bare screen. Omit it — it follows `product` (mobile → mobile, desktop / landing → desktop, slide / poster → other) or, with a custom `frameSize`, the size. Pass it only when those would guess wrong (e.g. the user wants a mini-program at a custom size). Stored with the design; the user can change it afterwards, you cannot.",
				},
				brief: { type: "string", description: "landing / mobile / desktop: one line about the subject, in English." },
				sector: { type: "string", enum: [...PAGE_SECTORS_ENUM], description: "landing: the closest sector." },
				screens: {
					type: "array",
					items: { type: "string" },
					description: "mobile / desktop: the screens to design, in your words.",
				},
				keep: {
					type: "array",
					items: { type: "string", enum: ["palette", "type"] },
					description:
						"What an existing brand the user named already fixes (its colour → palette); only the rest is dealt.",
				},
				have: {
					type: "array",
					items: { type: "string", enum: [...ASSETS_ENUM] },
					description: "Assets that really exist (the project's own photos or product photos, real UI screenshots).",
				},
				intent: INTENT_SCHEMA_SYNC,
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: async ({ host, session, trigger, actions }) => {
			const [
				{ resolveDefaultFrameSize },
				{ resolveStatusBar, statusBarNote },
				{ resolveInteractionMode },
				{ scaffoldDesign },
				{
					awaitProposalInDesign,
					dealInputFor,
					dealIntoDesign,
					dealtNote,
					DirectionError,
					directionModeFor,
					openDealSession,
					styleFixedByPack,
				},
				{ statedIntentFrom },
			] = await Promise.all([
				import("./astravia-design/product-size"),
				import("./astravia-design/status-bar"),
				import("./astravia-design/interaction-mode"),
				import("./astravia-design/scaffold"),
				import("./direction/deal-service"),
				import("./direction/intent"),
			]);
			// 硬闸而不是默认值：品类是这一步唯一需要判断的东西，而它在这一刻最清楚。
			// 从前这里没有参数，兜底就写死成桌面 1440x900，于是「用户要移动 App」在整条
			// 链路上无处可存——五个 frame 漏声明尺寸，整份设计静默落成桌面尺寸。
			const defaultFrameSize = resolveDefaultFrameSize(trigger.input);
			if (!defaultFrameSize) {
				return {
					ok: false,
					error: `Pass \`product\` (${PRODUCT_TYPES_SYNC.join(" | ")}) or an explicit \`frameSize\` in pixels. This is the size the design defaults to — decide it from what the user asked for, do not guess after the fact.`,
				};
			}
			// 落地页与 App 在建目录之前先校验发牌参数：缺了就整个调用失败，而不是先建出
			// 一份没有方向的设计——那样模型会直接开画，发牌这一步就再也回不来了。
			const directionMode = directionModeFor(trigger.input.product);
			let dealSession: Awaited<ReturnType<typeof openDealSession>> | null = null;
			let dealParams: CreateInput | null = null;
			if (directionMode) {
				const packed = await styleFixedByPack(host.fs, session.cwd, null);
				const keep = [...new Set([...(trigger.input.keep ?? []), ...(packed ? ["palette", "type"] : [])])];
				dealParams = { ...trigger.input, keep };
				dealSession = await openDealSession(ctx);
				try {
					dealInputFor(directionMode, dealParams);
				} catch (error) {
					if (!(error instanceof DirectionError)) throw error;
					return {
						ok: false,
						error: `${error.message} A ${trigger.input.product} design starts by dealing its art direction, so astravia_design_create needs it up front — pass \`brief\` too.`,
					};
				}
			}
			const statusBar = resolveStatusBar(trigger.input);
			const interactionMode = resolveInteractionMode({
				interaction: trigger.input.interaction,
				product: trigger.input.product,
				size: defaultFrameSize,
			});
			const result = await scaffoldDesign(
				host.fs,
				session.cwd,
				trigger.input.name ?? "design",
				defaultFrameSize,
				statusBar,
				interactionMode,
			);
			// Provider 在一个 Turn 内只执行一次：仅更新 presence 只能让下一 Turn 开闸。
			// 工具 handler 的 effect 会在当前 Turn 后续模型调用上重放，因此创建成功后
			// 还要显式覆盖本轮开头写入的 disable，避免 agent 只剩 astravia_design_create 可用。
			setDesignPresence(session.cwd, true);
			// 顶栏「打开画布」的列表跟着长一份，不必等下一次会话切换才看得见新设计。
			addDesignPath(session.cwd, result.astraviaDesignPath);
			for (const toolName of DESIGN_ONLY_TOOLS) actions.tools.enable(toolName);
			// 只在用户正在看这个会话时让画布切过去。后台会话建的设计不能把用户眼前的画布换掉
			// （同一项目的几个会话共用一块画布）；用户切到这个会话时 index.tsx 会按记录换过去。
			if (isSessionInView(session.id)) setPendingDesignPath(result.astraviaDesignPath, session.cwd);
			console.debug(
				`[astravia-ui-design:activity-tab-debug] astravia_design_create requesting canvas ${JSON.stringify({
					sessionCwd: session.cwd,
					astraviaDesignPath: result.astraviaDesignPath,
					tabId: CANVAS_TAB_ID,
				})}`,
			);
			// 记到会话名下：之后这个会话转到后台，截图、状态仍然操作这一份，而不是用户画布上那份。
			rememberSessionDesign(session.id, result.astraviaDesignPath);
			ctx.ui.setActivityTabVisible(CANVAS_TAB_ID, true, { cwd: session.cwd });
			openCanvasTab(ctx.ui, { cwd: session.cwd, sessionId: session.id });
			const stated = statedIntentFrom(trigger.input.intent);
			const dealt =
				directionMode === "page" && dealSession && dealParams
					? await dealIntoDesign(dealSession, host.fs, result.dirPath, dealParams, stated)
					: null;
			const proposal =
				directionMode === "app" && dealSession && dealParams
					? await awaitProposalInDesign(dealSession, host.fs, result.dirPath, dealParams, stated)
					: null;
			return {
				ok: true,
				astraviaDesignPath: result.astraviaDesignPath,
				sourcesDir: result.dirPath,
				defaultFrameSize,
				interactionMode,
				...(statusBar ? { statusBar } : {}),
				...(dealt
					? {
							direction: {
								mode: directionMode,
								options: dealt.options,
								...(dealt.ask.length > 0 ? { ask: dealt.ask } : {}),
								next: dealtNote(dealt.ask),
							},
						}
					: {}),
				...(proposal ? { direction: { mode: "app", ...proposal } } : {}),
				note: `${firstStep(dealt, proposal !== null)}Design created and opened on the canvas, with NO frames yet. Its default size is ${defaultFrameSize.width}x${defaultFrameSize.height} — still declare it per frame: every frames/<id>.tsx starts with \`export const frame = { width: ${defaultFrameSize.width}, height: ${defaultFrameSize.height}, title }\`, and a screen of a different product type declares its own. Never edit design.json. ${CREED_LINE} More than one screen? Write the shared chrome FIRST (components/, or frames/_layout.tsx), then every frame as a short skeleton so the whole set reaches the canvas immediately, and only then fill them in one at a time — see the astravia-ui-design skill.${statusBar ? statusBarNote(statusBar) : ""}`,
			};
		},
	});

	ctx.agent.registerTool<ScreenshotInput>({
		id: "astravia-design-screenshot",
		name: SCREENSHOT_TOOL_NAME,
		label: "%tool.astravia_design_screenshot%",
		description:
			"Capture and machine-check one or more rendered design frames. Prefer `frames` or `all: true` for a multi-screen checkpoint: the tool inspects sources once, reuses one delivery capture session, and returns one contact-sheet path to Read once. The existing `frame` form remains available for a targeted recheck. Each frame reports measured/source `issues`; `stalled: true` means two consecutive captures had the same image and issues, so stop blind edits instead of trying a third cosmetic change.\nDo NOT use to capture anything that is not a frame of an open .astd design — a dev server, a website, or an app you are building in the repo; drive those with the browser tooling instead.\nOnly for verifying frames of a .astd design document: the one this conversation is working on, unless `design` names another. It works whether or not that design is open on the canvas.",
		parameters: {
			type: "object",
			properties: {
				frame: {
					type: "string",
					description: "One frame id (the frames/<id>.tsx basename), e.g. `login`. Use for a targeted recheck.",
				},
				frames: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					maxItems: 12,
					description: "Frame ids to capture as one verification batch. Prefer this after changing several screens.",
				},
				all: {
					type: "boolean",
					description: "Set to true to capture every frame in the open design as one verification batch.",
				},
				design: DESIGN_PARAMETER,
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		// 交付截图必须复用宿主保留的第 4 个离屏会话（另 3 个属于画布位图队列），
		// 所以批量串行；上限 12 帧，外层留足内层极端超时与总览合成时间。
		timeoutMs: 270_000,
		handler: async ({ host, session, trigger }) => {
			let target: DesignTarget;
			try {
				target = await resolveDesignTarget(ctx, host.fs, session, trigger.input.design);
			} catch (error) {
				return { ok: false, error: error instanceof Error ? error.message : String(error) };
			}
			const [
				{ captureFrameOffscreen, offscreenRasterSupported },
				{ pruneSnapshots, snapshotPath },
				{ CREED_CHECK },
				{ DIRECTION_FILE },
				{ readDirectionTells },
				{ ensureDesignIgnored },
				{ pendingNotes },
				{ THEME_PLACEHOLDER_RULE },
				{ blockingSyntaxIssues },
				{ inspectIssues },
				{ layoutIssues },
				{ tellIssues },
				{
					composeVerificationSheet,
					designSourceFingerprints,
					recordVerificationCapture,
					resolveScreenshotSelection,
				},
			] = await Promise.all([
				import("./canvas/offscreen-raster"),
				import("./cards/snapshots"),
				import("./creed"),
				import("./direction/record"),
				import("./direction/direction-file"),
				import("./astravia-design/design-ignore"),
				import("./notes/types"),
				import("./astravia-design/check-sources"),
				import("./astravia-design/check-syntax"),
				import("./astravia-design/inspect"),
				import("./astravia-design/layout-probe"),
				import("./astravia-design/tells-probe"),
				import("./astravia-design/render-verification"),
			]);
			// 画布没开着这份设计（后台会话、或画布在看别的设计）时只能离屏渲染。
			if (!target.live && !offscreenRasterSupported()) {
				return { ok: false, error: HEADLESS_CAPTURE_UNSUPPORTED };
			}
			const live = target.live;
			const known = target.session.manifest.frames.map((frame) => frame.id);
			let selection: ReturnType<typeof resolveScreenshotSelection>;
			try {
				selection = resolveScreenshotSelection(trigger.input, known);
			} catch (error) {
				return {
					ok: false,
					error: error instanceof Error ? error.message : String(error),
				};
			}
			const { dirPath, astraviaDesignPath } = target;
			const designNotes = live ? live.notes.notes : await readNotesFile(host.fs, dirPath);
			// 源码检查与指纹各做一次，而不是跟帧数线性重复。
			const [sourceIssues, sourceFingerprints, tells] = await Promise.all([
				inspectIssues(ctx, host.fs, dirPath),
				designSourceFingerprints(host.fs, dirPath, known),
				readDirectionTells(host.fs, dirPath),
			]);
			const useOffscreen = offscreenRasterSupported();
			type Success = {
				ok: true;
				frame: string;
				path: string;
				dataUrl: string;
				width: number;
				height: number;
				issues: SourceIssue[];
				pendingNotes: number;
				verification: ReturnType<typeof recordVerificationCapture>;
			};
			type Failure = { ok: false; frame: string; retryable: boolean; error: string };
			type Result = Success | Failure;

			const captureOne = async (port: number, frameId: string): Promise<Result> => {
				const blocking = blockingSyntaxIssues(sourceIssues, frameId);
				if (blocking.length > 0) {
					return {
						ok: false,
						frame: frameId,
						retryable: true,
						error: `Frame "${frameId}" cannot build:\n${blocking
							.map((issue) => `${issue.file}${issue.line === null ? "" : `:${issue.line}`} — ${issue.message}`)
							.join("\n")}`,
					};
				}
				const frameSize = target.session.manifest.frames.find((frame) => frame.id === frameId);
				if (!frameSize) {
					const exists = await host.fs
						.readFile(`${dirPath}/frames/${frameId}.tsx`)
						.then(() => true)
						.catch(() => false);
					return {
						ok: false,
						frame: frameId,
						retryable: exists,
						error: exists
							? `Frame "${frameId}" exists but is not on the canvas yet. Wait for reconciliation and retry.`
							: `Unknown frame "${frameId}". Available frames: ${known.join(", ") || "(none)"}`,
					};
				}
				const buildError = frameErrorOf(target, frameId);
				if (buildError) {
					return { ok: false, frame: frameId, retryable: true, error: `Frame "${frameId}" cannot build:\n${buildError}` };
				}
				let dataUrl: string;
				let probe: unknown;
				try {
					if (useOffscreen || !live) {
						const raster = await captureFrameOffscreen({
							port,
							frameId,
							width: frameSize.width,
							height: frameSize.height,
							quality: SCREENSHOT_JPEG_QUALITY,
							probeLayout: true,
						});
						dataUrl = raster.dataUrl;
						probe = raster.probe;
					} else {
						dataUrl = await live.captureFrame(frameId);
					}
				} catch (error) {
					const reason = describeCaptureFailure(error);
					const late = frameErrorOf(target, frameId);
					return {
						ok: false,
						frame: frameId,
						retryable: true,
						error: late ? `Screenshot failed (${reason}); frame build error:\n${late}` : `Screenshot failed: ${reason}`,
					};
				}
				const lateError = frameErrorOf(target, frameId);
				if (lateError) {
					return { ok: false, frame: frameId, retryable: true, error: `Frame failed to build during capture:\n${lateError}` };
				}
				const frameIssues = [
					// 整份设计级的 issue（发了方向没选、主题还是占位）报给每一帧：哪一帧都不该在它清掉前算完成。
					...sourceIssues.filter(
						(issue) =>
							issue.file === `frames/${frameId}.tsx` || issue.file === DIRECTION_FILE || issue.rule === THEME_PLACEHOLDER_RULE,
					),
					...layoutIssues(probe, frameId),
					...tellIssues(probe, frameId, tells),
				];
				const capturedAt = Date.now();
				const path = snapshotPath(dirPath, frameId, capturedAt);
				await host.fs.writeFile(path, dataUrlBase64Payload(dataUrl), "base64");
				await pruneSnapshots(host.fs, dirPath, frameId);
				const framePendingNotes = pendingNotes(designNotes).filter(
					(note) => note.anchor.kind !== "free" && note.anchor.frameId === frameId,
				).length;
				return {
					ok: true,
					frame: frameId,
					path,
					dataUrl,
					width: frameSize.width,
					height: frameSize.height,
					issues: frameIssues,
					pendingNotes: framePendingNotes,
					verification: recordVerificationCapture({
						astraviaDesignPath,
						frameId,
						dataUrl,
						issues: frameIssues,
						sourceFingerprint: sourceFingerprints.get(frameId) ?? "",
						capturedAt,
					}),
				};
			};

			let results: Result[];
			try {
				results = await withDesignPort(ctx, target, async (port) => {
					const captured: Result[] = [];
					for (const frameId of selection.frameIds) captured.push(await captureOne(port, frameId));
					return captured;
				});
			} catch (error) {
				// 只有无画布时才会走到这里：租用引擎失败（依赖没装好、vite 起不来）。
				return {
					ok: false,
					retryable: true,
					error: `The design engine could not start for ${astraviaDesignPath}: ${error instanceof Error ? error.message : String(error)}`,
				};
			}
			const successful = results.filter((result): result is Success => result.ok);
			const failed = results.filter((result): result is Failure => !result.ok);
			if (successful.length > 0) await ensureDesignIgnored(host.fs, dirPath);

			if (selection.single) {
				const [result] = results;
				if (!result || !result.ok) return result ?? { ok: false, error: "No frame was captured." };
				return {
					ok: true,
					path: result.path,
					...(result.pendingNotes > 0 ? { pendingNotes: result.pendingNotes } : {}),
					...(result.issues.length > 0 ? { issues: result.issues } : {}),
					verification: result.verification,
					note: result.verification.stalled
						? "The image and measured issues are unchanged across two captures. Do not make a third blind edit; inspect the image/checker assumption and report the stalled result if it is a false positive."
						: `Read this screenshot now. Check hierarchy, copy, icon meaning, contrast, spacing, clipping and frame fill; make only evidence-based edits, then recheck this frame if needed. ${CREED_CHECK}`,
					cards: [screenshotCardDescriptor(astraviaDesignPath, dirPath, result.frame)],
				};
			}

			let overviewPath: string | null = null;
			if (successful.length > 1) {
				const sheet = await composeVerificationSheet(
					successful.map((result) => ({
						id: result.frame,
						width: result.width,
						height: result.height,
						dataUrl: result.dataUrl,
					})),
				);
				if (sheet) {
					overviewPath = snapshotPath(dirPath, "verification-overview", Date.now());
					await host.fs.writeFile(overviewPath, dataUrlBase64Payload(sheet), "base64");
					await pruneSnapshots(host.fs, dirPath, "verification-overview");
				}
			} else if (successful.length === 1) {
				overviewPath = successful[0].path;
			}
			const stalledFrames = successful.filter((result) => result.verification.stalled).map((result) => result.frame);
			return {
				ok: successful.length > 0,
				...(failed.length > 0 ? { partial: successful.length > 0, failed } : {}),
				...(overviewPath ? { path: overviewPath } : {}),
				frames: successful.map(({ frame, path, issues, pendingNotes: count, verification }) => ({
					frame,
					path,
					...(issues.length > 0 ? { issues } : {}),
					...(count > 0 ? { pendingNotes: count } : {}),
					verification,
				})),
				verification: {
					captured: successful.map((result) => result.frame),
					stalledFrames,
				},
				note: overviewPath
					? `Read the overview path once and compare all captured frames together. ${CREED_CHECK}${stalledFrames.length > 0 ? ` Stop blind edits on stalled frames: ${stalledFrames.join(", ")}.` : ""}`
					: "The overview could not be composed in this host. Read the per-frame paths listed in `frames`.",
				cards: successful.map((result) => screenshotCardDescriptor(astraviaDesignPath, dirPath, result.frame)),
			};
		},
	});

	ctx.agent.registerTool<{ design?: string }>({
		id: "astravia-design-status",
		name: "astravia_design_status",
		label: "%tool.astravia_design_status%",
		description:
			"Inspect the Astravia UI Design state: workspace designs, the open design, frames, shared UI, source-only `issues`, `renderVerification`, pending notes and engine diagnostics. `issues: []` only means the source checks are clear; it is never proof that UI verification passed. `renderVerification` reports which latest captures are clean, stale, unverified, or still have measured issues. Call this once before editing an existing design; use astravia_design_screenshot batches for subsequent verification.\nDo NOT use to survey a code repository, locate its UI source files or read its build state — use the ordinary file search and read tools instead.\nOnly for .astd design documents and the design canvas.",
		parameters: { type: "object", properties: { design: DESIGN_PARAMETER }, additionalProperties: false },
		scope_use: SCOPE_USE,
		handler: async ({ host, session, trigger }) => {
			const [
				{ findAstraviaDesignFiles },
				{ engineDiagnostics },
				{ inspectIssues },
				{ designSourceFingerprints, summarizeRenderVerification },
				{ readDesignDependencies },
				{ pendingNotes },
				{ SYNTAX_RULE },
			] = await Promise.all([
				import("./astravia-design/discover"),
				import("./engine/engine-manager"),
				import("./astravia-design/inspect"),
				import("./astravia-design/render-verification"),
				import("./astravia-design/design-package"),
				import("./notes/types"),
				import("./astravia-design/check-syntax"),
			]);
			const designs = await findAstraviaDesignFiles(host.fs, session.cwd);
			let target: DesignTarget | null = null;
			let unresolved: string | null = null;
			if (designs.length > 0 || trigger.input.design) {
				try {
					target = await resolveDesignTarget(ctx, host.fs, session, trigger.input.design, designs);
				} catch (error) {
					unresolved = error instanceof Error ? error.message : String(error);
				}
			}
			const engine = await engineDiagnostics(target?.dirPath ?? null);
			if (!target) {
				return { designs, open: null, engine, ...(unresolved ? { note: unresolved } : {}) };
			}
			const current: DesignTarget = target;
			const { dirPath, astraviaDesignPath } = current;
			const manifest = current.session.manifest;
			const frameIds = manifest.frames.map((frame) => frame.id);
			const [shell, issues, sourceFingerprints, designNotes, installed] = await Promise.all([
				inspectSharedShell(host.fs, dirPath),
				inspectIssues(ctx, host.fs, dirPath),
				designSourceFingerprints(host.fs, dirPath, frameIds),
				current.live ? Promise.resolve(current.live.notes.notes) : readNotesFile(host.fs, dirPath),
				readDesignDependencies(host.fs, dirPath),
			]);
			const renderVerification = summarizeRenderVerification(astraviaDesignPath, frameIds, sourceFingerprints);
			// 这份设计装过的第三方库。react 三件套不列：它们由引擎提供，每份设计都有，
			// 报出来只是每轮多几个 token。
			const dependencies = installed.filter(
				(name) => !ENGINE_PROVIDED_PACKAGES.includes(name as (typeof ENGINE_PROVIDED_PACKAGES)[number]),
			);
			return {
				designs,
				open: {
					astraviaDesignPath,
					sourcesDir: dirPath,
					// 画布此刻是否正开着这份设计。false 时截图照样可用（离屏渲染），只是用户眼前看不到。
					onCanvas: current.live !== null,
					// 这份设计是什么品类的。新画框漏声明尺寸时兜底就是它，所以
					// agent 补声明时该照着它写，而不是回去猜。
					...(manifest.defaultFrameSize ? { defaultFrameSize: manifest.defaultFrameSize } : {}),
					// 手机界面的状态栏设置：加新页面时照着它写，不要回到默认。
					...(manifest.statusBar ? { statusBar: manifest.statusBar } : {}),
					...(manifest.interactionMode ? { interactionMode: manifest.interactionMode } : {}),
					// 复用面先于画框列出：agent 是一屏一屏往下写的，看不见既有的
					// 外壳与组件就会在每个 frame 里重抄一遍导航栏。
					sharedShell: shell,
					// 已装的第三方库，import 前先看这里：装过的直接用，没有的
					// 先掂量能不能用 Tailwind + React 写出来，真需要才 astravia_design_install。
					...(dependencies.length > 0 ? { dependencies } : {}),
					// 保留 `issues` 字段兼容旧客户端/提示词，但明确它只来自源码检查。
					issues,
					renderVerification,
					// 用户在画布上留的待处理备注数。非零时先调 astravia_design_notes 看内容。
					pendingNotes: pendingNotes(designNotes).length,
					frames: manifest.frames.map((frame) => {
						const buildError = frameErrorOf(current, frame.id);
						return {
							id: frame.id,
							file: frame.file,
							title: frame.title,
							width: frame.width,
							height: frame.height,
							// 画布上实际生效的屏幕圆角（用户可能在画布上手动调过，以这个为准）。
							radius: frameRadius(frame),
							...(buildError ? { buildError } : {}),
						};
					}),
				},
				engine,
				note: statusNote(shell, issues, manifest.frames.length, renderVerification, SYNTAX_RULE),
			};
		},
	});

	interface SizesInput {
		query?: string;
		category?: SizeCategoryId;
	}

	// 不进 DESIGN_ONLY_TOOLS：「新建一个 iPhone 17 的设计」发生在设计存在之前，和 astravia_design_create 一样
	// 任何会话都得看得见。它只读一张表，没有误调的代价。
	ctx.agent.registerTool<SizesInput>({
		id: "astravia-design-sizes",
		name: "astravia_design_sizes",
		label: "%tool.astravia_design_sizes%",
		description:
			"Look up the canvas's preset device / paper sizes: width x height in CSS px and the device's screen corner radius (iPhone, iPad, Apple Watch, MacBook / desktop, A4-A6). This is the SAME table the user's size panel on the canvas uses, so a frame you size from it matches what the user would get by clicking the preset. Call it whenever the user names a device or paper size (\"iPhone 17\", \"iPad Pro 13 landscape\", \"Apple Watch 46mm\", \"A4\") instead of recalling pixels from memory — recent devices are exactly where memory is wrong. Then declare the result in the frame meta: `export const frame = { width, height, title, radius }`, and pass the same size to `astravia_design_create` `frameSize` when creating the design. Do NOT use for sizes the user gave in pixels, or for product types (`product` on astravia_design_create covers those).",
		parameters: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "Keywords, e.g. `iphone 17`, `ipad pro 13`, `watch 46`, `macbook pro 14`, `a4`. Every word must match. Omit to list the category (or everything).",
				},
				category: {
					type: "string",
					enum: [...SIZE_CATEGORY_IDS_SYNC],
					description: "Narrow to one category: phone, desktop, watch, paper, ipad.",
				},
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: async ({ trigger }) => {
			const { searchSizePresets } = await import("./astravia-design/size-presets");
			const matches = searchSizePresets(trigger.input.query, trigger.input.category);
			return {
				ok: true,
				count: matches.length,
				sizes: matches,
				note:
					matches.length === 0
						? "No preset matches. If the user gave pixels, use those; otherwise pick the closest device and say so."
						: "`radius` is the screen corner radius in px (0 = square corners); declare it as `radius` in the frame meta so the canvas rounds the frame like the device. `landscape` (iPad) is the same device turned sideways — swap width/height, the radius stays. Entries with `radiusEstimated` have an approximate radius, not a measured one: tell the user if it matters.",
			};
		},
	});

	/** 解析这次调用的目标 .astd，规则见 astravia-design/design-target 的 resolveAstraviaDesignPathForSession。 */
	const resolveAstraviaDesignPath = (host: { fs: PluginContext["fs"] }, toolSession: DesignToolSession, explicit?: string) =>
		resolveAstraviaDesignPathForSession(host.fs, toolSession, explicit);

	/**
	 * npm 包名（可带 `@version`）。
	 *
	 * 卡这个形状不是为了限制能装什么，而是因为这些串会直接进 npm 的 argv：不校验的话
	 * 一个 `--foo` 就从「包名」变成了「npm 的开关」。file:/git+ssh 之类的说明符也一并
	 * 挡掉——设计要装的是 registry 上的库。
	 */
	const PACKAGE_SPEC = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(?:@[a-z0-9-._~^><=|\s*]+)?$/i;

	interface InstallInput {
		packages?: string[];
		design?: string;
	}

	ctx.agent.registerTool<InstallInput>({
		id: "astravia-design-install",
		name: "astravia_design_install",
		label: "%tool.astravia_design_install%",
		description:
			"Install npm packages INTO this design (they land in the design's own package.json + node_modules, and travel with it). Use when a screen genuinely needs a library the design does not have — charts, markdown rendering, a rich text editor, an animation library — or a typeface (`@fontsource-variable/<slug>` / `@fontsource/<slug>`, then `@import` it at the top of theme.css). Import the package normally once this returns.\nDo NOT use to add a dependency to the user's own project, nor for icons (Iconify CSS classes are always available) or anything Tailwind utilities and plain React state already do well — run the repo's own package manager in a terminal for project dependencies instead.\nOnly for packages that frames of a .astd design import.",
		parameters: {
			type: "object",
			properties: {
				packages: {
					type: "array",
					items: { type: "string" },
					description:
						'npm package names, optionally with a version (`recharts`, `react-markdown@10`). Install everything you need in ONE call — each call is a separate npm round-trip.',
				},
				design: {
					type: "string",
					description: "Path to the `x.astd/` directory (default: the design open on the canvas).",
				},
			},
			required: ["packages"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: async ({ host, session, trigger }) => {
			const packages = trigger.input.packages ?? [];
			if (packages.length === 0) {
				return { ok: false, error: "Pass at least one package name in `packages`." };
			}
			const invalid = packages.filter((spec) => !PACKAGE_SPEC.test(spec.trim()));
			if (invalid.length > 0) {
				return {
					ok: false,
					error: `Not valid npm package names: ${invalid.join(", ")}. Pass registry names, optionally with a version (\`recharts\`, \`react-markdown@10\`).`,
				};
			}
			let designDir: string;
			try {
				designDir = await resolveAstraviaDesignPath(host, session, trigger.input.design);
			} catch (error) {
				return { ok: false, error: error instanceof Error ? error.message : String(error) };
			}
			try {
				markEngineUsed();
				const { installDesignDependencies } = await import("./engine/engine-manager");
				const outputTail = await installDesignDependencies(
					ctx,
					designDir,
					packages.map((spec) => spec.trim()),
					() => {},
				);
				return {
					ok: true,
					design: designDir,
					installed: packages,
					outputTail,
					note: "Installed into this design — import them normally now. The canvas reloads on its own; if a frame that imports one of these still shows a build error, screenshot it again after your next edit.",
				};
			} catch (error) {
				return {
					ok: false,
					error: `Install failed: ${error instanceof Error ? error.message : String(error)}`,
				};
			}
		},
	});

	// 外部重工具：同步注册元数据（保持工具表与描述立即可用），实际调用时再按需加载实现模块。
	ctx.agent.registerTool({
		id: "astravia-design-export",
		name: "astravia_design_export",
		label: "%tool.astravia_design_export%",
		description:
			"Export the design this conversation is working on as deliverable files into the current working directory: `format: \"pdf\"` writes one PDF with one page per frame; `format: \"images\"` writes one full-size PNG per frame into a `<design>-frames/` folder. Every file holds the frame's FULL content, including what scrolls below the frame's viewport. Omit `frames` to export every frame in canvas order. Existing files are never overwritten.\nExport ONE format per request, the one the user named: \"export PDF\" is `pdf` only, \"export images\" is `images` only. Never produce both in the same request — each format re-renders every frame, so doubling it doubles a slow export. If the user did not say which format, ask instead of exporting both.\nDo NOT use for design verification or to look at your own work — that is astravia_design_screenshot; this tool performs no checks and its output is not meant to be Read back.\nOnly for when the user asks to export, download or hand off the design as PDF or images.",
		parameters: {
			type: "object",
			properties: {
				format: {
					type: "string",
					enum: ["pdf", "images"],
					description: "`pdf`: one PDF, one page per frame. `images`: one PNG per frame.",
				},
				frames: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					description: "Frame ids to export, in this order. Omit to export every frame (canvas order).",
				},
				design: DESIGN_PARAMETER,
			},
			required: ["format"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 900_000,
		handler: lazyToolHandler(ctx, "astravia_design_export", async (captureCtx) => {
			const { registerExportTool } = await import("./materials/export-tool");
			registerExportTool(captureCtx, { scopeUse: SCOPE_USE });
		}),
	});

	ctx.agent.registerTool({
		id: "astravia-design-direction",
		name: "astravia_design_direction",
		label: "%tool.astravia_design_direction%",
		description:
			'Set the art direction for a new landing page or app screens, so the look is decided instead of defaulted. Landing pages: `deal` returns three options drawn from a researched library. App screens: `propose` three directions of your own (the tool checks they avoid generated defaults and differ from each other); `deal` with `for: "app"` reprints how and some raw ingredients. Then `choose` one by id to get its direction sheet (theme.css tokens, fonts to install, composition), saved in the design as direction.json; `show` reprints it in a later turn; `redraw` re-deals one landing slot for a stated reason. `style` applies a ready-made style from the user\'s design library, for any product type, and only when the user named that style themselves (a product, "in the Linear style", or a named visual style, "Doodle Pop", "玻璃拟态", "涂鸦风格"); adjectives such as minimal, premium, playful or retro are not names and never use it.\nDo NOT use when the design follows a style pack or DESIGN.md unless `keep` is ["palette","type"], for slides or posters (except `style`), or for code in the user\'s own repository.\nOnly for the .astd design open on the canvas.',
		parameters: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["deal", "propose", "choose", "show", "redraw", "style"] },
				for: {
					type: "string",
					enum: ["page", "app"],
					description:
						"deal: `page` for a landing or marketing page, `app` for screens people work in (dashboard, admin, settings, inbox).",
				},
				sector: { type: "string", enum: [...PAGE_SECTORS_ENUM], description: "deal, page: the closest sector." },
				brief: { type: "string", description: "deal: one line about the subject, in English." },
				tone: {
					type: "string",
					enum: [...PAGE_TONES_ENUM],
					description: "deal, page: only when the user clearly asked for one.",
				},
				sections: {
					type: "array",
					items: { type: "string" },
					description:
						"deal, page: section roles after the hero, in the order of the page's argument (features, showcase, how-it-works, testimonial, proof, stats, pricing, faq, cta, footer, intro, about, work, gallery, list, contact).",
				},
				screens: {
					type: "array",
					items: { type: "string" },
					description: "deal, app: the screens to design, in your words.",
				},
				have: {
					type: "array",
					items: { type: "string", enum: [...ASSETS_ENUM] },
					description:
						"deal: assets that really exist — the project's own photography or product photos, real product-ui screenshots, an illustration set, or an image-tool you can call. Leave out what you do not have.",
				},
				keep: {
					type: "array",
					items: { type: "string", enum: ["palette", "type"] },
					description: "deal: slots a brand, style pack or DESIGN.md already fixes; only the rest is dealt.",
				},
				intent: INTENT_SCHEMA_SYNC,
				obvious: {
					type: "string",
					description: "propose: the version you would make by habit for this brief — its colours, typeface and layout.",
				},
				options: PROPOSAL_SCHEMA_SYNC,
				id: { type: "string", description: "choose: one of the dealt or proposed ids." },
				answers: {
					type: "object",
					additionalProperties: { type: "string" },
					description: "choose: the user's picks for the questions in `ask`, by question id (the look answer is `id`).",
				},
				preferences: PREFERENCES_SCHEMA_SYNC,
				style: { type: "string", description: "style: the style name exactly as the user said it." },
				slot: {
					type: "string",
					description: "redraw (landing pages): direction, hero, type, palette, section:<role>.",
				},
				reason: {
					type: "string",
					description: "redraw: why the dealt slot cannot work. propose after a choice: why the chosen direction is being replaced.",
				},
				design: DESIGN_PARAMETER,
			},
			required: ["action"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: lazyToolHandler(ctx, "astravia_design_direction", async (captureCtx) => {
			const { registerDirectionTool } = await import("./direction/direction-tool");
			registerDirectionTool(captureCtx, { scopeUse: SCOPE_USE });
		}),
	});

	ctx.agent.registerTool({
		id: "astravia-design-assets",
		name: "astravia_design_assets",
		label: "%tool.astravia_design_assets%",
		description:
			"Find real pictures for the open design and download them into its assets/. `search` queries free, commercially usable libraries (Unsplash photos, Openverse, Wikimedia Commons, NASA) and returns one numbered contact sheet to Read once; `get` downloads a result by `ref` — or any image `url` you found with web search — cropped to the slot's display `width`×`height`, records its credit in assets/CREDITS.json and returns the import line; `credits` lists them for your report.\nDo NOT use for images in the user's own repository, or to fetch anything that is not an image.\nOnly for the .astd design open on the canvas.",
		parameters: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["search", "get", "credits"] },
				query: { type: "string", description: 'search: what is in the picture, in English ("night sky over desert").' },
				sources: {
					type: "array",
					items: { type: "string", enum: [...SEARCH_SOURCES_ENUM] },
					description: "search: limit to these libraries (default all). photos = curated Unsplash set; nasa = space.",
				},
				orientation: { type: "string", enum: ["landscape", "portrait", "square"] },
				limit: { type: "number", description: "search: results to return, at most 12 (default)." },
				ref: { type: "string", description: "get: a result's ref from search." },
				url: { type: "string", description: "get: any direct image URL found elsewhere (license is recorded as unverified)." },
				page: { type: "string", description: "get with url: the page the image came from, for the credit." },
				width: { type: "number", description: "get: the slot's display width in px." },
				height: { type: "number", description: "get: the slot's display height in px." },
				name: { type: "string", description: "get: a short file name, e.g. `hero-desert`." },
				design: DESIGN_PARAMETER,
			},
			required: ["action"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 120_000,
		handler: lazyToolHandler(ctx, "astravia_design_assets", async (captureCtx) => {
			const { registerAssetsTool } = await import("./assets/assets-tool");
			registerAssetsTool(captureCtx, { scopeUse: SCOPE_USE });
		}),
	});

	ctx.agent.registerTool({
		id: "astravia-design-history",
		name: "astravia_design_history",
		label: "%tool.astravia_design_history%",
		description:
			"List this design's saved versions, newest first. A version is saved automatically after every turn that changed the design, titled with what the user asked for. Use it when the user wants to go back to how the design was earlier, or asks what changed recently — then pass the chosen `version` to astravia_design_restore. Do NOT try to reconstruct an old version by editing files: the real content is here.",
		parameters: {
			type: "object",
			properties: {
				design: {
					type: "string",
					description: "Path to the `x.astd/` directory (default: the design open on the canvas).",
				},
				limit: { type: "number", description: "How many versions to return (default 30)." },
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: lazyToolHandler(ctx, "astravia_design_history", async (captureCtx) => {
			const { registerHistoryTools } = await import("./history/history-tools");
			registerHistoryTools(captureCtx, { resolveAstraviaDesignPath, scopeUse: SCOPE_USE });
		}),
	});

	ctx.agent.registerTool({
		id: "astravia-design-restore",
		name: "astravia_design_restore",
		label: "%tool.astravia_design_restore%",
		description:
			"Restore the design to one of the versions from astravia_design_history. The files go back to how they were at that version, and the restore itself is saved as a new version — so nothing is lost and you can restore again if the user says you picked the wrong one. Call astravia_design_history first; never guess a version id.\nDo NOT use to undo changes in the user's own repository — that is the repo's own version control, reached through git in a terminal.\nOnly for rolling a .astd design document back to one of its own saved versions.",
		parameters: {
			type: "object",
			properties: {
				version: { type: "string", description: "`version` from astravia_design_history." },
				design: {
					type: "string",
					description: "Path to the `x.astd/` directory (default: the design open on the canvas).",
				},
			},
			required: ["version"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		handler: lazyToolHandler(ctx, "astravia_design_restore", async (captureCtx) => {
			const { registerHistoryTools } = await import("./history/history-tools");
			registerHistoryTools(captureCtx, { resolveAstraviaDesignPath, scopeUse: SCOPE_USE });
		}),
	});

	interface NotesInput {
		ids?: string[];
		resolve?: { id: string; reply: string }[];
		design?: string;
	}

	/** 拿到一批待办时的干活方式。列表读取与 resolve 后的续办共用。 */
	const NOTES_WORK_THROUGH_HINT =
		"Read every screenshot path — the numbered pins mark each note's position (numbers match `number`). `element.source` (file:line) was re-resolved just now and is the authoritative edit target unless `anchorStale`. Work through them ONE AT A TIME: edit for a note, verify it with astravia_design_screenshot, then immediately call astravia_design_notes with `resolve` for that single note before starting the next one. Do not batch the replies until the end — the user watches each note flip to resolved on the canvas as you go, and a turn that dies halfway must leave the finished ones already marked.";

	/**
	 * resolve 之后还有待办。这条提示得把「还没完」说死：这些备注多半是用户在你干活
	 * 期间新贴上来的，不会有任何消息通知你，这里就是它们唯一的入口。
	 */
	const NOTES_KEEP_GOING_HINT = `You are NOT done — \`notes\` above lists what is still pending, including anything the user pinned while you were working (nothing else will notify you about those). Keep going in this same turn: handle the next one now, resolve it, and repeat until a resolve comes back with \`pendingRemaining: 0\`. Do not report back or end your turn while notes remain. ${NOTES_WORK_THROUGH_HINT}`;

	const NOTES_ALL_CLEAR_HINT =
		"All notes are resolved — nothing is pending on the canvas. You can finish the rest of your checks and report back.";

	/** astravia_design_notes 返回给模型的一条备注。 */
	interface NoteView {
		number: number;
		id: string;
		status: "pending" | "resolved";
		messages: { author: string; text: string }[];
		/** 锚在哪：frame 内（含元素）或画布空白处。 */
		location:
			| { kind: "frame"; frame: string; frameFile: string; x: number; y: number }
			| { kind: "canvas"; x: number; y: number; detachedFromDeletedFrame?: string };
		/** 元素锚（刚刚现场重解析过）；`source` 即 `frames/x.tsx:行号`。 */
		element?: { source: string | null; domPath: string; tag: string; text: string };
		/** true = 原锚定元素在当前 DOM 里已找不到，element 是放置时的旧快照，行号不可信。 */
		anchorStale?: boolean;
	}

	ctx.agent.registerTool<NotesInput>({
		id: "astravia-design-notes",
		name: "astravia_design_notes",
		label: "%tool.astravia_design_notes%",
		description:
			"User notes pinned on the design canvas (Figma-style comments addressed to you). No args: list PENDING notes — each with its thread, a freshly re-resolved source anchor (`element.source` = file:line, authoritative unless `anchorStale`), and per-frame screenshots where numbered pins mark note positions (numbers match `number`). `ids`: read specific notes instead. `resolve`: after fixing, reply per note to mark it resolved — this is the ONLY way to write notes; never edit .notes.json directly.\nDo NOT use for what the user wrote to you in this conversation, for code review comments or for issue trackers — act on those directly instead; and never as an end-of-turn habit on a turn that touched no .astd design, e.g. after editing pages in the user's own codebase.\nOnly for notes pinned on the design canvas of an open .astd design.",
		parameters: {
			type: "object",
			properties: {
				ids: {
					type: "array",
					items: { type: "string" },
					description: "Note ids to read (default: all pending notes).",
				},
				resolve: {
					type: "array",
					items: {
						type: "object",
						properties: {
							id: { type: "string" },
							reply: {
								type: "string",
								description: "What you changed, one or two sentences, in the user's language.",
							},
						},
						required: ["id", "reply"],
						additionalProperties: false,
					},
					description: "Mark notes resolved with a reply each. Only resolve notes you actually addressed.",
				},
				design: DESIGN_PARAMETER,
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		// 读取要为每个涉及的 frame 拉活体 + 截图 + 合成，逐帧 30s 的链路可能串联多次。
		timeoutMs: 120_000,
		handler: async ({ host, session, trigger }) => {
			const { ids, resolve } = trigger.input;
			let astraviaDesignPath: string;
			try {
				astraviaDesignPath = await resolveAstraviaDesignPath(host, session, trigger.input.design);
			} catch (error) {
				return { ok: false, error: error instanceof Error ? error.message : String(error) };
			}
			const [{ notesFilePath }, { noteStatus, parseNotesFile, pendingNotes }] = await Promise.all([
				import("./notes/notes-store"),
				import("./notes/types"),
			]);
			// 画布正开着这份设计才走活体（NotesStore 是画布那边的唯一写者，锚点也只有活体能保鲜）；
			// 画布开着别的设计时，这份设计照「没开画布」处理，直接读写文件。
			const canvas = getCanvasController();
			const controller = canvas && canvas.session.astraviaDesignPath === astraviaDesignPath ? canvas : null;

			// —— 回写：agent 处理完的备注在这里定点落状态（插件仍是唯一写者）。 ——
			if (resolve && resolve.length > 0) {
				if (controller) {
					const unknown: string[] = [];
					controller.notes.batch(() => {
						for (const entry of resolve) {
							if (!controller.notes.appendMessage(entry.id, "agent", entry.reply)) unknown.push(entry.id);
						}
					});
					await controller.notes.flush();
					const remaining = pendingNotes(controller.notes.notes);
					const head = {
						ok: unknown.length === 0,
						resolved: resolve.length - unknown.length,
						...(unknown.length > 0 ? { unknownIds: unknown } : {}),
						pendingRemaining: remaining.length,
					};
					if (remaining.length === 0) return { ...head, note: NOTES_ALL_CLEAR_HINT };
					/**
					 * 还有待办就连同锚点与标注图一并回给它。
					 *
					 * 只回一个 `pendingRemaining: 2` 是不够的——实测 agent 拿到这个数字照样
					 * 收工报告，因为「用户交代的那件事」已经做完了。而这些备注往往是用户在
					 * 它干活期间新贴上来的，除了这里没有别的入口能送到它眼前。把下一批活直接
					 * 摆上来，顺带省掉它再查一次的那趟往返（那一趟同样要拉活体、截图）。
					 */
					const next = await readNotesLive(controller, host, remaining, noteStatus);
					return {
						...head,
						notes: next.notes,
						...(next.screenshots.length > 0 ? { screenshots: next.screenshots } : {}),
						note: NOTES_KEEP_GOING_HINT,
					};
				}
				// 画布没开着这份设计：没有别的写者，直接 patch 文件（同样按 id 定点，不整体重写语义）。
				const dirPath = astraviaDesignPath;
				const path = notesFilePath(dirPath);
				const file = parseNotesFile(await host.fs.readFile(path).then((r) => r.content, () => ""));
				const unknown: string[] = [];
				for (const entry of resolve) {
					const note = file.notes.find((candidate) => candidate.id === entry.id);
					if (!note) {
						unknown.push(entry.id);
						continue;
					}
					note.messages.push({ author: "agent", text: entry.reply, at: Date.now() });
				}
				await host.fs.writeFile(path, `${JSON.stringify(file satisfies NotesFile, null, "\t")}\n`);
				// 画布没开：拉不了活体，给不出保鲜锚点与标注图，只能列出冻结快照。
				const remaining = pendingNotes(file.notes);
				return {
					ok: unknown.length === 0,
					resolved: resolve.length - unknown.length,
					...(unknown.length > 0 ? { unknownIds: unknown } : {}),
					pendingRemaining: remaining.length,
					...(remaining.length > 0
						? {
								notes: remaining.map((note, index) => toNoteView(note, index + 1, dirPath, noteStatus)),
								note: NOTES_KEEP_GOING_HINT,
							}
						: { note: NOTES_ALL_CLEAR_HINT }),
				};
			}

			// —— 读取。画布没开时退化成纯文本锚点（截不了标注图，锚点也无法保鲜）。 ——
			if (!controller) {
				const dirPath = astraviaDesignPath;
				const file = parseNotesFile(await host.fs.readFile(notesFilePath(dirPath)).then((r) => r.content, () => ""));
				const targets = ids && ids.length > 0 ? file.notes.filter((note) => ids.includes(note.id)) : pendingNotes(file.notes);
				return {
					ok: true,
					notes: targets.map((note, index) => toNoteView(note, index + 1, dirPath, noteStatus)),
					note: "This design is not open on the canvas, so anchors are frozen snapshots (source line numbers may have drifted) and no annotated screenshots are available. Locate elements by their text/domPath if a line looks wrong.",
				};
			}

			const all = controller.notes.notes;
			const targets = ids && ids.length > 0 ? all.filter((note) => ids.includes(note.id)) : pendingNotes(all);
			const unknownIds = ids?.filter((id) => !controller.notes.noteById(id)) ?? [];
			if (targets.length === 0) {
				return { ok: true, notes: [], ...(unknownIds.length > 0 ? { unknownIds } : {}), note: "No pending notes." };
			}
			const { notes: views, screenshots } = await readNotesLive(controller, host, targets, noteStatus);
			return {
				ok: true,
				notes: views,
				...(unknownIds.length > 0 ? { unknownIds } : {}),
				...(screenshots.length > 0 ? { screenshots } : {}),
				note: NOTES_WORK_THROUGH_HINT,
			};
		},
	});

	/**
	 * 读一批备注：锚点保鲜 + 每帧标注图。画布开着才走这条（要拉活体）。
	 *
	 * 读取与 resolve 后的「还剩什么」共用同一条实现：agent 处理完一条后，剩下的待办
	 * 连同标注图一并回给它，省掉一次往返，也省掉它自己想起来要再查一次。
	 */
	async function readNotesLive(
		controller: CanvasController,
		host: { fs: PluginContext["fs"] },
		targets: readonly DesignNote[],
		statusOf: (note: DesignNote) => "pending" | "resolved",
	): Promise<{ notes: NoteView[]; screenshots: { frame: string; path: string }[] }> {
		const [{ composeNotePins }, { pruneSnapshots, snapshotPath }, { ensureDesignIgnored }] = await Promise.all([
			import("./notes/annotate"),
			import("./cards/snapshots"),
			import("./astravia-design/design-ignore"),
		]);
		const { dirPath } = controller.session;
		const numberOf = new Map(targets.map((note, index) => [note.id, index + 1]));

		// 按 frame 分组做锚点保鲜 + 标注图；自由备注只有文本。
		const frames = controller.session.manifest.frames;
		const byFrame = new Map<string, DesignNote[]>();
		for (const note of targets) {
			const anchor = note.anchor;
			if (anchor.kind === "free") continue;
			if (!frames.some((frame) => frame.id === anchor.frameId)) continue;
			const group = byFrame.get(anchor.frameId) ?? [];
			group.push(note);
			byFrame.set(anchor.frameId, group);
		}

		const staleIds = new Set<string>();
		const screenshots: { frame: string; path: string }[] = [];
		for (const [frameId, group] of byFrame) {
			const frame = frames.find((candidate) => candidate.id === frameId);
			if (!frame) continue;
			// 保鲜：元素锚按 domPath 重查（行号跟着代码走），frame 锚按坐标补一次 hit-test。
			const queries: ElementQuery[] = group.map((note) => {
				const anchor = note.anchor;
				if (anchor.kind === "element") return { domPath: anchor.element.domPath };
				if (anchor.kind === "frame") return { x: anchor.fx, y: anchor.fy };
				return { x: 0, y: 0 }; // free 不进分组，纯类型收口
			});
			let payloads: (SelectedElementPayload | null)[] = [];
			try {
				payloads = await controller.resolveNoteElements(frameId, queries);
			} catch {
				payloads = queries.map(() => null);
			}
			controller.notes.batch(() => {
				group.forEach((note, index) => {
					const payload = payloads[index];
					if (payload) {
						controller.notes.upgradeAnchor(note.id, {
							domPath: payload.domPath,
							tag: payload.tag,
							text: payload.text,
							classes: payload.classes,
							source: payload.source,
						});
					} else if (note.anchor.kind === "element") {
						staleIds.add(note.id);
					}
				});
			});
			// 标注图：干净截图 + 编号气泡二次合成（编号与返回列表严格同号）。
			try {
				const dataUrl = await controller.captureFrame(frameId);
				const annotated = await composeNotePins(
					dataUrl,
					{ width: frame.width, height: frame.height },
					group.map((note) => ({
						fx: note.anchor.kind === "free" ? 0 : note.anchor.fx,
						fy: note.anchor.kind === "free" ? 0 : note.anchor.fy,
						label: numberOf.get(note.id) ?? 0,
					})),
				);
				const path = snapshotPath(dirPath, `notes-${frameId}`, Date.now());
				await host.fs.writeFile(path, dataUrlBase64Payload(annotated), "base64");
				await ensureDesignIgnored(host.fs, dirPath);
				await pruneSnapshots(host.fs, dirPath, `notes-${frameId}`);
				screenshots.push({ frame: frameId, path });
			} catch {
				// 截不到图不拦整个读取：文本锚点仍然可用。
			}
		}

		// 保鲜写回后从 store 取最新锚点。
		const notes = targets.map((note) => {
			const fresh = controller.notes.noteById(note.id) ?? note;
			const view = toNoteView(fresh, numberOf.get(note.id) ?? 0, dirPath, statusOf);
			if (staleIds.has(note.id)) view.anchorStale = true;
			return view;
		});
		return { notes, screenshots };
	}

	/** DesignNote → 模型视图（与画布/抽屉共享同一份状态推导）。 */
	function toNoteView(
		note: DesignNote,
		number: number,
		dirPath: string,
		statusOf: (note: DesignNote) => "pending" | "resolved",
	): NoteView {
		const base = {
			number,
			id: note.id,
			status: statusOf(note),
			messages: note.messages.map((message) => ({ author: message.author, text: message.text })),
		};
		if (note.anchor.kind === "free") {
			return {
				...base,
				location: {
					kind: "canvas",
					x: note.anchor.x,
					y: note.anchor.y,
					...(note.anchor.detachedFrom ? { detachedFromDeletedFrame: note.anchor.detachedFrom } : {}),
				},
			};
		}
		return {
			...base,
			location: {
				kind: "frame",
				frame: note.anchor.frameId,
				frameFile: `${dirPath}/frames/${note.anchor.frameId}.tsx`,
				x: note.anchor.fx,
				y: note.anchor.fy,
			},
			...(note.anchor.kind === "element"
				? {
						element: {
							source: note.anchor.element.source,
							domPath: note.anchor.element.domPath,
							tag: note.anchor.element.tag,
							text: note.anchor.element.text,
						},
					}
				: {}),
		};
	}
}
