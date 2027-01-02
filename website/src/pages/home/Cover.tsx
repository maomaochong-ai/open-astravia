import type { CSSProperties } from "react";
import { useEffect, useState } from "react";
import { PixelSnow } from "../../app/fx/PixelSnow";
import { useTr } from "../../app/i18n";
import { useLang } from "../../app/lang";
import { useTheme } from "../../app/theme";
import { ExternalLink, Icon, Link } from "../../app/ui";
import { resolveDownloadOs, type DownloadOs } from "../../lib/download-target";
import {
	parseSponsorFeed,
	readCachedHomepageSponsor,
	selectHomepageSponsor,
	SPONSOR_FEED_URLS,
	writeCachedHomepageSponsor,
	type HomepageSponsor,
} from "../../lib/sponsor-feed";
import { TestFlightCta } from "./TestFlightCta";
import { ChatThread } from "./host/ChatThread";
import { SESSIONS, type HostPanelTab } from "./host/data";
import { Sidebar } from "./host/Sidebar";
import { TaskPanel } from "./host/TaskPanel";
import { WindowFrame } from "./host/WindowFrame";
import "./cover.css";

type MetaItem = { key: string; label: string; value: string };

const META: MetaItem[] = [
	{ key: "license", label: "协议", value: "Apache-2.0" },
	{ key: "os", label: "平台", value: "macOS · Windows · Linux" },
	{ key: "model", label: "模型", value: "自带 Key 或本地模型" },
	{ key: "price", label: "价格", value: "软件免费" },
];

const DOWNLOAD_LABELS: Record<DownloadOs, string> = {
	windows: "下载 Windows 版",
	macos: "下载 macOS 版",
	linux: "下载 Linux 版",
	mobile: "下载客户端",
};

function PlatformGlyph({ os }: { os: DownloadOs }) {
	if (os === "windows") {
		return (
			<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path d="M3 4.5 10.5 3.5v8H3v-7Zm8.5-1.15L21 2v9.5h-9.5v-8.15ZM3 12.5h7.5v8L3 19.5v-7Zm8.5 0H21V22l-9.5-1.35V12.5Z" />
			</svg>
		);
	}
	return <Icon.Download size={16} />;
}

/** 中文按字、拉丁词按词切分：中文逐字渐入，英文按单词渐入。 */
function splitUnits(text: string): string[] {
	return text.match(/[\u3400-\u9fff]|[A-Za-z0-9][A-Za-z0-9'’./-]*|\s+|[^\sA-Za-z0-9\u3400-\u9fff]/g) ?? [];
}

/** 逐字渐入：每个单元按序号错开延迟（--w 交给 CSS 计算）。 */
function WordReveal({ text, start = 0 }: { text: string; start?: number }) {
	const units = splitUnits(text);
	return (
		<>
			{units.map((unit, index) => {
				if (!unit.trim()) return <span key={`space-${index}`}> </span>;
				return (
					<span
						className="cover-word"
						key={`${unit}-${index}`}
						style={{ "--w": start + index } as CSSProperties}
					>
						{unit}
					</span>
				);
			})}
		</>
	);
}

export function HomeCover() {
	const t = useTr();
	const { lang } = useLang();
	const { theme } = useTheme();
	const [activeId, setActiveId] = useState(SESSIONS[0].id);
	const [downloadOs, setDownloadOs] = useState<DownloadOs>("mobile");
	const [sponsor, setSponsor] = useState<HomepageSponsor | null>(() => readCachedHomepageSponsor(Date.now()));
	const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
	const [panelCollapsed, setPanelCollapsed] = useState(false);
	const [panelTab, setPanelTab] = useState<HostPanelTab>(SESSIONS[0].panel);
	const [standalone, setStandalone] = useState(false);
	const [standaloneTab, setStandaloneTab] = useState<"session" | HostPanelTab>("session");

	const selectSession = (id: string) => {
		setActiveId(id);
		const next = SESSIONS.find((item) => item.id === id);
		if (next) setPanelTab(next.panel);
		setStandaloneTab((prev) => {
			if (prev === "session" || !next) return "session";
			return next.tabs.includes(prev) ? prev : "session";
		});
	};

	const openPanel = (tab: HostPanelTab) => {
		setPanelTab(tab);
		if (standalone) setStandaloneTab(tab);
	};

	const toggleStandalone = () => {
		const next = !standalone;
		setStandalone(next);
		if (next) {
			setPanelCollapsed(false);
			setStandaloneTab("session");
		}
	};

	useEffect(() => {
		if (typeof navigator !== "undefined") setDownloadOs(resolveDownloadOs(navigator.userAgent));
	}, []);

	useEffect(() => {
		let alive = true;
		const load = async () => {
			for (const url of SPONSOR_FEED_URLS) {
				if (!alive) return;
				// 每个源单独限时：某个源解析失败或超时不能拖累后续镜像。
				const controller = new AbortController();
				const timer = window.setTimeout(() => controller.abort(), 3500);
				try {
					const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
					if (!response.ok) continue;
					const sponsors = parseSponsorFeed(await response.json());
					if (!sponsors) continue;
					const active = selectHomepageSponsor(sponsors, Date.now());
					if (active) {
						if (alive) setSponsor(active);
						writeCachedHomepageSponsor(active);
						return;
					}
				} catch {
					// 当前源不可用，继续尝试下一个镜像。
				} finally {
					window.clearTimeout(timer);
				}
			}
		};
		void load();
		return () => {
			alive = false;
		};
	}, []);
	const session = SESSIONS.find((item) => item.id === activeId) ?? SESSIONS[0];

	const fullLine = t("为真实工作而生的开源 Harness");
	const cut = fullLine.indexOf("Harness");
	const head = cut >= 0 ? fullLine.slice(0, cut) : fullLine;
	const tail = cut >= 0 ? fullLine.slice(cut + "Harness".length) : "";
	const headCount = splitUnits(head).length;

	return (
		<section className="cover" id="top" data-section="cover">
			<div className="cover__scene" aria-hidden="true" />
			<div className="cover__snow" aria-hidden="true">
				<PixelSnow />
			</div>

			<div className="cover__inner">
				<div className="cover__copy">
					<h1 className="cover__title">
						<span className="sr-only">
							{t("为真实工作而生的开源 Harness：写得了代码，也做得来设计")}
						</span>
						<span className="cover__title-visual" aria-hidden="true">
							<span className="cover__line">
								<WordReveal text={head} start={0} />
								<span className="cover-sel">
									<span className="cover-sel__box" />
									<WordReveal text="Harness" start={headCount} />
									<span className="cover-sel__handle cover-sel__handle--tl" />
									<span className="cover-sel__handle cover-sel__handle--tr" />
									<span className="cover-sel__handle cover-sel__handle--bl" />
									<span className="cover-sel__handle cover-sel__handle--br" />
									<span className="cover-sel__cursor">
										<svg className="cover-sel__arrow" viewBox="0 0 24 24" fill="currentColor">
											<path d="M5 2.5 5 19.2 9.4 14.9 12.4 21.2 14.9 20 11.9 13.8 18 13.4Z" />
										</svg>
										<span className="cover-sel__tag">Astravia</span>
									</span>
								</span>
								<WordReveal text={tail} start={headCount + 1} />
							</span>
							<span className="cover__line cover__line--sub">
								<WordReveal text={t("写得了代码，也做得来设计")} start={headCount + 2} />
							</span>
						</span>
					</h1>

					<p className="cover__sub">
						{t(
							"开源、本地优先的桌面智能体：读懂整个项目、改写代码、执行命令并整理 Git 提交，也能做出可运行的 React 设计，顺手处理文档和表格。装在你自己的电脑上，模型自己配。",
						)}
					</p>

					<div className="cover__cta">
						<Link to="/download" className="btn btn--solid btn--lg cover__cta-main">
							<PlatformGlyph os={downloadOs} />
							<span>{t(DOWNLOAD_LABELS[downloadOs])}</span>
						</Link>
						<ExternalLink
							href="https://github.com/maomaochong-ai/open-astravia"
							className="btn btn--lg cover__cta-gh"
						>
							<Icon.GitHub size={16} />
							<span>{t("去 GitHub 看看")}</span>
						</ExternalLink>
						<TestFlightCta />
					</div>

					<ul className="cover__meta">
						{META.map((item) => (
							<li key={item.key}>
								<span className="cover__meta-label">{t(item.label)}</span>
								<span className="cover__meta-value">{t(item.value)}</span>
							</li>
						))}
					</ul>

					<div className="cover__ad">
						<span className="cover__ad-label">{t("广告位")}</span>
						{sponsor ? (
							<>
								<a
									className="cover__ad-sponsor"
									href={sponsor.url}
									target="_blank"
									rel="noopener noreferrer sponsored"
								>
									{(() => {
										const logo =
											theme === "dark"
												? (sponsor.logo?.dark ?? sponsor.logo?.light ?? sponsor.icon)
												: (sponsor.logo?.light ?? sponsor.logo?.dark ?? sponsor.icon);
										return logo ? (
											<img className="cover__ad-logo" src={logo} alt={sponsor.name} loading="lazy" />
										) : null;
									})()}
									<span className="cover__ad-text">{sponsor.tagline[lang]}</span>
								</a>
							</>
						) : (
							<>
								<img
									className="cover__ad-logo"
									src="/logo-m.png"
									width="24"
									height="24"
									alt=""
									loading="lazy"
								/>
								<span className="cover__ad-text">{t("这里可以展示你的产品")}</span>
							</>
						)}
						<a
							className="cover__ad-link"
							href={`mailto:perfectyork@163.com?subject=${encodeURIComponent(t("Astravia 官网广告位投放咨询"))}`}
						>
							<span>{t("联系投放")}</span>
						</a>
					</div>
				</div>

				<WindowFrame
					title={t(session.title)}
					sessions={SESSIONS}
					activeId={activeId}
					onSelectSession={selectSession}
					onNewSession={() => selectSession(SESSIONS.find((item) => item.kind === "normal")?.id ?? SESSIONS[0].id)}
					sidebarCollapsed={sidebarCollapsed}
					onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
					panelCollapsed={panelCollapsed}
					onTogglePanel={() => setPanelCollapsed((value) => !value)}
					onOpenCanvas={() => {
						setPanelCollapsed(false);
						openPanel("design");
					}}
					standalone={standalone}
					standaloneTab={standaloneTab}
					onStandaloneTabChange={(tab) => {
						setStandaloneTab(tab);
						if (tab !== "session") setPanelTab(tab);
					}}
					onToggleStandalone={toggleStandalone}
					sidebar={
						<Sidebar
							sessions={SESSIONS}
							activeId={activeId}
								onSelect={selectSession}
								onCollapse={() => setSidebarCollapsed(true)}
						/>
					}
					main={<ChatThread key={session.id} session={session} onOpenPanel={openPanel} />}
					panel={
						<TaskPanel
							key={session.id}
							session={session}
							tab={standalone ? (standaloneTab === "session" ? session.panel : standaloneTab) : panelTab}
							hideTabs={standalone}
							onEnterStandalone={(tab) => {
								setPanelCollapsed(false);
								setStandalone(true);
								setStandaloneTab(tab);
							}}
							onTabChange={(tab) => {
								if (standalone) setStandaloneTab(tab);
								else setPanelTab(tab);
							}}
						/>
					}
				/>
			</div>
		</section>
	);
}
