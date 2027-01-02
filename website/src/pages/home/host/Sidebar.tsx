import { useState } from "react";
import {
	Bot,
	ChevronDown,
	ChevronRight,
	Command,
	Folder,
	Home,
	LayoutGrid,
	Library,
	Palette,
	PanelLeft,
	Plus,
	RefreshCw,
	Settings,
	Sparkles,
	SquarePen,
} from "lucide-react";
import { useTr } from "../../../app/i18n";
import { Icon } from "../../../app/ui";
import { HOST_PROJECTS, type HostSession } from "./data";


type NavKey = "new" | "automation" | "knowledge" | "abilities" | "agents" | "design" | "github" | "more";

export function Sidebar({
	sessions,
	activeId,
	onSelect,
	onCollapse,
}: {
	sessions: HostSession[];
	activeId: string;
	onSelect: (id: string) => void;
	onCollapse?: () => void;
}) {
	const t = useTr();
	const [activeNav, setActiveNav] = useState<NavKey>("new");
	const [openProjects, setOpenProjects] = useState<ReadonlySet<string>>(() => new Set(["open-astravia"]));

	const toggleProject = (id: string) => {
		setOpenProjects((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const navItems: { key: NavKey; label: string; icon: React.ReactNode }[] = [
		{ key: "new", label: t("新会话"), icon: <SquarePen size={15} /> },
		{ key: "automation", label: t("自动化"), icon: <Sparkles size={15} /> },
		{ key: "knowledge", label: t("知识库"), icon: <Library size={15} /> },
		{ key: "abilities", label: t("能力"), icon: <LayoutGrid size={15} /> },
		{ key: "agents", label: t("专家团队"), icon: <Bot size={15} /> },
		{ key: "design", label: t("设计"), icon: <Palette size={15} /> },
		{ key: "github", label: "GitHub", icon: <Icon.GitHub size={15} /> },
		{ key: "more", label: t("更多"), icon: <ChevronDown size={14} /> },
	];

	return (
		<aside className="host-side" aria-label={t("侧栏导航")}>
			<div className="host-side__top">
				<span className="host-side__traffic" aria-hidden="true">
					<i />
					<i />
					<i />
				</span>
				<div className="host-side__top-actions">
					<button
						className="host-side__tool"
						type="button"
						aria-label={t("命令菜单")}
						title={`${t("命令菜单")} (⌘T)`}
					>
						<Command size={14} />
					</button>
					<button
						className="host-side__tool"
						type="button"
						aria-label={t("收起侧栏")}
						title={t("收起侧栏")}
						onClick={onCollapse}
					>
						<PanelLeft size={15} />
					</button>
				</div>
			</div>

			<nav className="host-side__nav" aria-label={t("侧栏导航")}>
				{navItems.map((item) => (
					<button
						className={
							activeNav === item.key
								? "host-side__item host-side__nav-btn is-active"
								: "host-side__item host-side__nav-btn"
						}
						type="button"
						key={item.key}
						aria-pressed={activeNav === item.key}
						onClick={() => setActiveNav(item.key)}
					>
						{item.icon}
						<span>{item.label}</span>
					</button>
				))}
			</nav>

			<div className="host-side__scroll">
				<p className="host-side__heading">{t("项目")}</p>
				{HOST_PROJECTS.map((project) => {
					const open = openProjects.has(project.id);
					const projectSessions = sessions.filter((session) => session.project === project.id);
					return (
						<div className="host-side__project" key={project.id}>
							<button
								className={open ? "host-side__folder host-side__folder--open" : "host-side__folder"}
								type="button"
								aria-expanded={open}
								onClick={() => toggleProject(project.id)}
							>
								{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
								<Folder size={14} />
								<span>{project.label}</span>
							</button>
							{open ? (
								<ul className="host-side__sessions">
									{projectSessions.map((session) => {
										const active = session.id === activeId;
										return (
											<li key={session.id}>
												<button
													className={active ? "host-side__session is-active" : "host-side__session"}
													type="button"
													aria-pressed={active}
													onClick={() => onSelect(session.id)}
												>
													<span className="host-side__session-spin" aria-hidden="true">
														<RefreshCw size={13} />
													</span>
													<span className="host-side__session-title">{t(session.title)}</span>
												</button>
											</li>
										);
									})}
								</ul>
							) : null}
						</div>
					);
				})}

			</div>

			<div className="host-side__foot">
				<div className="host-side__spaces" role="group" aria-label={t("工作空间")}>
					<button
						className="host-side__space is-active"
						type="button"
						aria-label={t("本地工作区")}
						aria-pressed="true"
						title={t("本地工作区")}
					>
						<Home size={15} />
					</button>
					<button
						className="host-side__space"
						type="button"
						aria-label={t("项目")}
						aria-pressed="false"
						title={t("项目")}
					>
						<Folder size={15} />
					</button>
					<button
						className="host-side__space"
						type="button"
						aria-label={t("设计")}
						aria-pressed="false"
						title={t("设计")}
					>
						<Palette size={15} />
					</button>
					<button
						className="host-side__space"
						type="button"
						aria-label={t("新建工作空间")}
						title={t("新建工作空间")}
					>
						<Plus size={15} />
					</button>
				</div>
				<div className="host-side__settings-group" role="group">
					<button
						className="host-side__tool"
						type="button"
						aria-label={t("设置")}
						title={t("设置")}
					>
						<Settings size={15} />
					</button>
				</div>
			</div>
		</aside>
	);
}
