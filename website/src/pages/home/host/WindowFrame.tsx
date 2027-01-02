import type { ReactNode } from "react";
import { useState } from "react";
import {
	ChevronDown,
	Folder,
	GitBranch,
	Minimize2,
	Palette,
	PanelLeft,
	PanelRight,
	Pin,
	Share,
	SquarePen,
	SquareTerminal,
} from "lucide-react";
import { HiveIcon } from "../../../app/icons";
import { useTr } from "../../../app/i18n";
import { Icon } from "../../../app/ui";
import type { HostPanelTab, HostSession } from "./data";

const PANEL_LABELS: Record<HostPanelTab, string> = {
	hive: "蜂巢",
	files: "文件",
	git: "Git",
	design: "设计",
	github: "GitHub",
};

function panelIcon(tab: HostPanelTab): ReactNode {
	switch (tab) {
		case "hive":
			return <HiveIcon size={13} />;
		case "files":
			return <Folder size={13} aria-hidden="true" />;
		case "git":
			return <GitBranch size={13} aria-hidden="true" />;
		case "design":
			return <Palette size={13} aria-hidden="true" />;
		case "github":
			return <Icon.GitHub size={13} />;
	}
}

/** 桌面端应用外壳：分屏与独立模式、同项目会话切换与活动栏布局。 */
export function WindowFrame({
	title,
	sidebar,
	main,
	panel,
	sessions,
	activeId,
	onSelectSession,
	sidebarCollapsed = false,
	onToggleSidebar,
	onNewSession,
	panelCollapsed = false,
	onTogglePanel,
	onOpenCanvas,
	standalone = false,
	standaloneTab = "session",
	onStandaloneTabChange,
	onToggleStandalone,
}: {
	title: string;
	sidebar: ReactNode;
	main: ReactNode;
	panel: ReactNode;
	sessions: HostSession[];
	activeId: string;
	onSelectSession: (id: string) => void;
	sidebarCollapsed?: boolean;
	onToggleSidebar?: () => void;
	onNewSession?: () => void;
	panelCollapsed?: boolean;
	onTogglePanel?: () => void;
	onOpenCanvas?: () => void;
	standalone?: boolean;
	standaloneTab?: "session" | HostPanelTab;
	onStandaloneTabChange?: (tab: "session" | HostPanelTab) => void;
	onToggleStandalone?: () => void;
}) {
	const t = useTr();
	const [menuOpen, setMenuOpen] = useState(false);
	const [pinned, setPinned] = useState(false);
	const [terminalOpen, setTerminalOpen] = useState(false);
	const [exported, setExported] = useState(false);
	const active = sessions.find((session) => session.id === activeId);
	const projectSessions = active
		? sessions.filter((session) => session.project === active.project)
		: sessions;

	const sessionMenu = menuOpen ? (
		<ul className="host-frame__menu" role="listbox" aria-label={t("选择会话")}>
			{active ? (
				<li className="host-frame__menu-project" role="presentation">
					{active.project}
				</li>
			) : null}
			{projectSessions.map((session) => (
				<li key={session.id}>
					<button
						className={session.id === activeId ? "is-active" : undefined}
						type="button"
						role="option"
						aria-selected={session.id === activeId}
						onClick={() => {
							onSelectSession(session.id);
							setMenuOpen(false);
						}}
					>
						{t(session.title)}
					</button>
				</li>
			))}
		</ul>
	) : null;

	return (
		<figure className="cover__window">
			<figcaption className="sr-only">
				{t("Astravia 桌面客户端界面示意：窗口从左到右依次为导航侧栏、当前会话，以及文件、Git 和蜂巢面板。")}
			</figcaption>
			<div className="host-frame host-theme">
				<picture className="host-frame__snow host-frame__snow--back" aria-hidden="true">
					<source media="(min-width: 640px)" srcSet="/scene/window-snow.webp" />
					<img src="/scene/window-snow-mobile.webp" width="780" height="98" alt="" decoding="async" />
				</picture>
				<img
					className="host-frame__pet"
					src="/mascot/maomao-winter.webp"
					width="480"
					height="270"
					alt=""
					decoding="async"
				/>
				<div className="host-frame__snow host-frame__snow--front" aria-hidden="true">
					<img src="/scene/window-snow-front.webp" width="2560" height="164" alt="" decoding="async" />
				</div>
				<div className="host-frame__shell">
					<div
						className={[
							"host-app",
							sidebarCollapsed ? "is-side-collapsed" : "",
							panelCollapsed ? "is-panel-collapsed" : "",
							standalone ? "is-standalone" : "",
						]
							.filter(Boolean)
							.join(" ")}
					>
						{sidebar}
						<div className="host-content">
							<div className="host-frame__bar">
								<div className="host-frame__left">
									{sidebarCollapsed ? (
										<div className="host-frame__trigger-group">
											<button
												className="host-frame__icon-btn"
												type="button"
												aria-label={t("展开侧栏")}
												title={t("展开侧栏")}
												onClick={onToggleSidebar}
											>
												<PanelLeft size={15} />
											</button>
											<button
												className="host-frame__icon-btn"
												type="button"
												aria-label={t("新会话")}
												title={t("新会话")}
												onClick={onNewSession}
											>
												<SquarePen size={15} />
											</button>
										</div>
									) : null}
									{standalone && active ? (
										<div className="host-standalone-tabs" role="tablist" aria-label={t("独立模式标签")}>
											<div className="host-standalone-menu">
												<button
													className={
														standaloneTab === "session"
															? "host-standalone-tab is-active"
															: "host-standalone-tab"
													}
													type="button"
													role="tab"
													aria-selected={standaloneTab === "session"}
													aria-haspopup="listbox"
													aria-expanded={menuOpen}
													title={title}
													onClick={() => {
														onStandaloneTabChange?.("session");
														setMenuOpen((open) => !open);
													}}
												>
													<span className="host-standalone-tab__crumb">{active.project}</span>
													<span className="host-frame__slash" aria-hidden="true">
														/
													</span>
													<span>{t("对话")}</span>
													<ChevronDown size={12} aria-hidden="true" />
												</button>
												{sessionMenu}
											</div>
											{active.tabs.map((tabId) => (
												<button
													key={tabId}
													className={
														standaloneTab === tabId
															? "host-standalone-tab is-active"
															: "host-standalone-tab"
													}
													type="button"
													role="tab"
													aria-selected={standaloneTab === tabId}
													onClick={() => {
														setMenuOpen(false);
														onStandaloneTabChange?.(tabId);
													}}
												>
													{panelIcon(tabId)}
													<span>{t(PANEL_LABELS[tabId])}</span>
													{tabId === "hive" ? (
														<span className="seg__badge">{active.tasks.length}</span>
													) : null}
												</button>
											))}
										</div>
									) : (
										<>
											{active ? (
												<span className="host-frame__crumb" title={active.project}>
													{active.project}
												</span>
											) : null}
											{active ? (
												<span className="host-frame__slash" aria-hidden="true">
													/
												</span>
											) : null}
											<div className="host-frame__title-wrap">
												<button
													className="host-frame__title"
													type="button"
													aria-haspopup="listbox"
													aria-expanded={menuOpen}
													onClick={() => setMenuOpen((open) => !open)}
												>
													<span>{title}</span>
													<ChevronDown size={13} aria-hidden="true" />
												</button>
												{sessionMenu}
											</div>
										</>
									)}
								</div>
								<div className="host-frame__actions">
									{active?.kind === "design" ? (
										<>
											<span className="host-frame__branch">
												<GitBranch size={13} aria-hidden="true" />
												dev
											</span>
											<button
												className="host-frame__canvas-btn"
												type="button"
												onClick={() => {
													setMenuOpen(false);
													onOpenCanvas?.();
												}}
											>
												{t("打开画布")}
											</button>
										</>
									) : null}
									<div className="host-frame__action-group" role="group" aria-label={t("会话操作")}>
										<button
											className="host-frame__icon-btn"
											type="button"
											aria-label={exported ? t("已导出会话") : t("导出会话")}
											title={exported ? t("已导出会话") : t("导出会话")}
											aria-pressed={exported}
											onClick={() => setExported((value) => !value)}
										>
											<Share size={16} />
										</button>
										<button
											className="host-frame__icon-btn"
											type="button"
											aria-label={pinned ? t("取消窗口置顶") : t("窗口置顶")}
											title={pinned ? t("取消窗口置顶") : t("窗口置顶")}
											aria-pressed={pinned}
											onClick={() => setPinned((value) => !value)}
										>
											<Pin size={16} />
										</button>
										<button
											className="host-frame__icon-btn"
											type="button"
											aria-label={terminalOpen ? t("关闭终端") : t("打开终端")}
											title={terminalOpen ? t("关闭终端") : t("打开终端")}
											aria-pressed={terminalOpen}
											onClick={() => setTerminalOpen((value) => !value)}
										>
											<SquareTerminal size={16} />
										</button>
										{standalone ? null : (
											<button
												className="host-frame__icon-btn host-frame__panel-toggle"
												type="button"
												aria-label={panelCollapsed ? t("展开活动栏") : t("收起活动栏")}
												aria-pressed={panelCollapsed}
												title={panelCollapsed ? t("展开活动栏") : t("收起活动栏")}
												onClick={onTogglePanel}
											>
												<PanelRight size={16} />
											</button>
										)}
										{standalone ? (
											<button
												className="host-frame__icon-btn host-frame__mode-toggle"
												type="button"
												aria-label={t("退出独立模式")}
												title={t("退出独立模式")}
												onClick={onToggleStandalone}
											>
												<Minimize2 size={16} />
											</button>
										) : null}
									</div>
								</div>
							</div>
							{standalone ? (
								<div className="host-frame__body host-frame__body--standalone">
									{standaloneTab === "session" ? <div className="host-main">{main}</div> : panel}
								</div>
							) : (
								<div className="host-frame__body">
									<div className="host-main">{main}</div>
									{panel}
								</div>
							)}
						</div>
					</div>
				</div>
			</div>
		</figure>
	);
}
