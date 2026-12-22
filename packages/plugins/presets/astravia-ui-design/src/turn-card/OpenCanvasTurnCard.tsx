import { useActiveConversation, useConversationMessages, useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getVisibleCanvasCwd, onCanvasVisibility } from "../canvas/design-runtime";
import { designName, openCanvasFor } from "../header/canvas-header-action";
import { getPluginCtx } from "../plugin-context";
import { cachedDesignPaths, subscribeDesignPaths } from "../astravia-design/design-presence";
import { matchDesignPath } from "../astravia-design/path-match";
import { sessionDesignOf } from "../astravia-design/design-target";
import { sessionDidDesignWork } from "../astravia-design/design-work";

const chevron = (
	<svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
		<path d="M6 15l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);

const check = (
	<svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
		<path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);

/** 路径里设计名之前的那段目录，下拉里用来区分同名设计。 */
function parentDir(astraviaDesignPath: string): string {
	const normalized = astraviaDesignPath.replaceAll("\\", "/");
	const slash = normalized.lastIndexOf("/");
	return slash <= 0 ? "" : normalized.slice(0, slash);
}

/**
 * 消息列表底部的「打开画布」入口（turn 卡）。
 *
 * 画布不再在切入会话时自动展开，只在用户正在看的会话新建设计时打开一次；其余时候
 * 由这里给入口。只在这个会话做过设计、且画布此刻不在用户眼前时出现——在有设计稿的
 * 仓库里写代码不该每轮都挂一个入口（那种情况顶栏的「打开画布」仍然在）。
 *
 * 外壳先检查画布可见性与工作区设计列表：画布已在眼前或没有设计时直接返回 null，
 * 不挂载内层组件，从而避免在流式输出期间订阅 useConversationMessages() 造成每 token 重渲染。
 *
 * 不做卡片：没有边框和底色、按内容宽度，只是一行安静的入口，hover 才浮出底色。
 * 项目里有多份设计时，右侧的箭头列出全部；会话还没认领过哪一份时，点主按钮直接展开列表。
 */
export function OpenCanvasTurnCard(): JSX.Element | null {
	const { id, cwd } = useActiveConversation();
	const visibleCanvasCwd = useSyncExternalStore(onCanvasVisibility, getVisibleCanvasCwd);
	const designs = useSyncExternalStore(subscribeDesignPaths, () => (cwd ? cachedDesignPaths(cwd) : undefined));

	if (!cwd || visibleCanvasCwd === cwd) return null;
	// 设计稿已经被删光了：没有画布可开。
	if (designs && designs.length === 0) return null;

	return <OpenCanvasTurnCardBody id={id} cwd={cwd} designs={designs} />;
}

interface OpenCanvasTurnCardBodyProps {
	id: string | null;
	cwd: string;
	designs: string[] | undefined;
}

function OpenCanvasTurnCardBody({ id, cwd, designs }: OpenCanvasTurnCardBodyProps): JSX.Element | null {
	const { t } = useTranslation();
	const messages = useConversationMessages();
	const scanRef = useRef<{
		convId: string | null;
		firstId: string | null;
		checkedCount: number;
		didDesign: boolean;
	}>({ convId: null, firstId: null, checkedCount: 0, didDesign: false });

	const didDesign = useMemo(() => {
		const prev = scanRef.current;
		const firstId = messages[0]?.id ?? null;
		const sameSeries = prev.convId === id && prev.firstId === firstId && messages.length >= prev.checkedCount;
		if (sameSeries && prev.didDesign) {
			prev.checkedCount = messages.length;
			return true;
		}
		// 增量扫描：只看上次末尾那条（流式阶段 toolNames 可能刚补上）及之后新增的消息。
		const start = sameSeries && prev.checkedCount > 0 ? prev.checkedCount - 1 : 0;
		const found = sessionDidDesignWork(start === 0 ? messages : messages.slice(start));
		scanRef.current = {
			convId: id,
			firstId,
			checkedCount: messages.length,
			didDesign: found,
		};
		return found;
	}, [id, messages]);

	const [menuOpen, setMenuOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const menuId = useId();

	// 点别处 / Esc 关掉下拉。捕获阶段监听，免得消息列表里别的元素先把事件吃掉。
	useEffect(() => {
		if (!menuOpen) return;
		const onPointerDown = (event: PointerEvent): void => {
			if (rootRef.current?.contains(event.target as Node)) return;
			setMenuOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setMenuOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [menuOpen]);

	if (!didDesign) return null;
	// 打开这个会话在做的那份；老会话没有记录时，项目里只有一份就开它，否则让用户从列表里挑。
	const own = id ? sessionDesignOf(id) : null;
	const ownInDesigns = designs ? matchDesignPath(designs, own) : null;
	const target = own && (!designs || ownInDesigns) ? (ownInDesigns ?? own) : designs?.length === 1 ? designs[0] : null;
	const choices = designs && designs.length > 1 ? designs : null;
	const iconUrl = getPluginCtx().plugin.iconUrl;

	const open = (astraviaDesignPath: string | null): void => {
		setMenuOpen(false);
		openCanvasFor(cwd, astraviaDesignPath ?? undefined);
	};
	const onPrimary = (): void => {
		if (!target && choices) setMenuOpen((current) => !current);
		else open(target);
	};

	return (
		<div ref={rootRef} className="relative inline-flex max-w-full items-center text-[12px]">
			<button
				type="button"
				onClick={onPrimary}
				aria-haspopup={!target && choices ? "menu" : undefined}
				aria-expanded={!target && choices ? menuOpen : undefined}
				className="group inline-flex min-w-0 items-center gap-2 rounded-full py-1 pr-2.5 pl-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				{iconUrl ? (
					<img src={iconUrl} alt="" className="size-4 shrink-0 object-contain" draggable={false} />
				) : (
					<span aria-hidden className="icon-[solar--palette-2-linear] size-4 shrink-0 text-muted-foreground" />
				)}
				{target ? <span className="min-w-0 truncate font-medium text-foreground">{designName(target)}</span> : null}
				<span className="shrink-0 text-muted-foreground transition-colors group-hover:text-foreground">
					{t("header.openCanvas")}
				</span>
			</button>
			{choices ? (
				<button
					type="button"
					onClick={() => setMenuOpen((current) => !current)}
					title={t("turnCard.openCanvas.choose")}
					aria-label={t("turnCard.openCanvas.choose")}
					aria-haspopup="menu"
					aria-expanded={menuOpen}
					aria-controls={menuOpen ? menuId : undefined}
					className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
						menuOpen ? "bg-accent/50 text-foreground" : ""
					}`}
				>
					{chevron}
				</button>
			) : null}
			{menuOpen && choices ? (
				// 入口贴着输入框，向上弹出。
				<div
					id={menuId}
					role="menu"
					aria-label={t("turnCard.openCanvas.choose")}
					className="absolute bottom-full left-0 z-50 mb-1.5 max-h-72 min-w-56 max-w-80 overflow-y-auto rounded-xl bg-popover p-1 shadow-xl ring-1 ring-black/5 dark:ring-white/10"
				>
					{choices.map((astraviaDesignPath) => {
						const current = astraviaDesignPath === target;
						const dir = parentDir(astraviaDesignPath);
						return (
							<button
								key={astraviaDesignPath}
								type="button"
								role="menuitemradio"
								aria-checked={current}
								onClick={() => open(astraviaDesignPath)}
								title={astraviaDesignPath}
								className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent"
							>
								<span className="min-w-0 flex-1">
									<span className="block truncate text-foreground">{designName(astraviaDesignPath)}</span>
									{dir && dir !== cwd ? (
										<span className="block truncate text-[11px] text-muted-foreground/70">{dir}</span>
									) : null}
								</span>
								<span className={`shrink-0 text-primary ${current ? "" : "invisible"}`}>{check}</span>
							</button>
						);
					})}
				</div>
			) : null}
		</div>
	);
}
