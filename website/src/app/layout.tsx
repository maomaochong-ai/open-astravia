import { useEffect, useRef, useState } from "react";
import { type RoutePath, useRoutePath } from "./router";
import { useTheme } from "./theme";
import { useLang } from "./lang";
import { formatStars, useGitHubStars } from "./github-stars";
import { ExternalLink, Icon, Link, useReveal } from "./ui";

type NavItem = {
	path: RoutePath;
	label: { zh: string; en: string };
	icon: "grid" | "spark" | "download" | "info";
};

const NAV_ITEMS: NavItem[] = [
	{ path: "/", label: { zh: "产品", en: "Product" }, icon: "grid" },
	{ path: "/features", label: { zh: "功能", en: "Features" }, icon: "spark" },
	{ path: "/download", label: { zh: "下载", en: "Download" }, icon: "download" },
	{ path: "/about", label: { zh: "关于", en: "About" }, icon: "info" },
];

const NAV_ICONS = {
	grid: (
		<>
			<rect x="3" y="3" width="7" height="7" rx="1.6" />
			<rect x="14" y="3" width="7" height="7" rx="1.6" />
			<rect x="3" y="14" width="7" height="7" rx="1.6" />
			<rect x="14" y="14" width="7" height="7" rx="1.6" />
		</>
	),
	spark: (
		<>
			<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" />
			<path d="m18.5 16 .9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9Z" />
		</>
	),
	download: (
		<>
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<path d="m7 10 5 5 5-5" />
			<path d="M12 15V3" />
		</>
	),
	info: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 11v5" />
			<path d="M12 8h.01" />
		</>
	),
};

/**
 * GitHub 入口：左侧 GitHub 徽标，右侧星星数。
 * 数字在拿到前只显示星形占位，不用「0」冒充——「0 颗星」是错误信息。
 */
function GitHubBadge({ count, label }: { count: number | null; label: string }) {
	return (
		<>
			<svg className="nav__gh-logo" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
				<path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3Z" />
			</svg>
			<span className="nav__gh-star" aria-hidden="true">
				<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
					<path d="m12 3 2.6 5.6 6.1.8-4.5 4.2 1.1 6-5.3-3-5.3 3 1.1-6L3.3 9.4l6.1-.8Z" />
				</svg>
			</span>
			<span className="nav__gh-count">{count === null ? "—" : formatStars(count)}</span>
			<span className="sr-only">{label}</span>
		</>
	);
}

export function SiteHeader() {
	const { theme, toggle } = useTheme();
	const { lang, toggle: toggleLang } = useLang();
	const path = useRoutePath();
	const stars = useGitHubStars();
	const toggleRef = useRef<HTMLButtonElement | null>(null);
	const [open, setOpen] = useState(false);

	useEffect(() => {
		const onScroll = () => {
			const nav = document.querySelector(".nav");
			nav?.classList.toggle("is-scrolled", window.scrollY > 8);
		};
		onScroll();
		window.addEventListener("scroll", onScroll, { passive: true });
		return () => window.removeEventListener("scroll", onScroll);
	}, []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !open) return;
			setOpen(false);
			toggleRef.current?.focus();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, setOpen]);

	return (
		<header className={open ? "nav open" : "nav"}>
			<div className="nav__inner">
				<Link to="/" className="nav__brand" ariaLabel={lang === "zh" ? "Astravia 首页" : "Astravia home"}>
					<img className="nav__mark" src="/banner-rounded.png" width="26" height="26" alt="" />
					<span className="nav__name">Astravia</span>
				</Link>

				<nav className="nav__pill" id="navLinks" aria-label={lang === "zh" ? "主导航" : "Main navigation"}>
					{NAV_ITEMS.map((item) => (
						<Link
							key={item.path}
							to={item.path}
							className="nav__link"
							ariaCurrent={path === item.path}
							onClick={() => setOpen(false)}
						>
							<svg
								aria-hidden="true"
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.7"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								{NAV_ICONS[item.icon]}
							</svg>
							<span>{lang === "zh" ? item.label.zh : item.label.en}</span>
						</Link>
					))}
				</nav>

				<div className="nav__actions">
					<ExternalLink
						href="https://github.com/maomaochong-ai/open-astravia"
						className="nav__gh"
						ariaLabel={lang === "zh" ? "在 GitHub 上查看源码与 Star 数" : "View source and stars on GitHub"}
					>
						<GitHubBadge count={stars} label={lang === "zh" ? "GitHub 星标数" : "GitHub stars"} />
					</ExternalLink>
					<button
						className="nav__lang"
						type="button"
						aria-label={lang === "zh" ? "切换语言 / Switch language" : "Switch language / 切换语言"}
						title={lang === "zh" ? "EN" : "中文"}
						onClick={toggleLang}
					>
						{/* 纯图标：地球。当前语言靠 title / aria-label 说明，不再用「中 / EN」文字占位 */}
						<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
							<circle cx="12" cy="12" r="9" />
							<path d="M3 12h18" />
							<path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" />
						</svg>
					</button>
					<button
						className={theme === "dark" ? "nav__theme is-dark" : "nav__theme is-light"}
						type="button"
						aria-pressed={theme === "dark"}
						aria-label={theme === "dark" ? (lang === "zh" ? "切换到浅色模式" : "Switch to light mode") : lang === "zh" ? "切换到深色模式" : "Switch to dark mode"}
						onClick={toggle}
					>
						<svg
							aria-hidden="true"
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.6"
							strokeLinecap="round"
							strokeLinejoin="round"
						>
							<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
						</svg>
					</button>
					<button
						className="nav__toggle"
						ref={toggleRef}
						type="button"
						aria-expanded={open}
						aria-label={open ? (lang === "zh" ? "关闭菜单" : "Close menu") : lang === "zh" ? "打开菜单" : "Open menu"}
						aria-controls="navLinks"
						onClick={() => setOpen(!open)}
					>
						<span />
						<span />
					</button>
				</div>
			</div>
		</header>
	);
}

export function SiteFooter() {
	const year = new Date().getFullYear();
	const { theme } = useTheme();
	const { lang } = useLang();
	const zh = lang === "zh";
	// 海报自带底色：深色主题用深底那张，浅色主题换浅底那张，否则和界面撞出粗边框。
	const wechatPoster = theme === "light" ? "/community/wechat-group-light.png" : "/community/wechat-group.png";

	return (
		<footer className="footer">
			<div className="wrap">
				<div className="footer__grid">
					<div className="footer__brand-col">
						<Link to="/" className="footer__brand">
							<img src="/banner-rounded.png" width="26" height="26" alt="" />
							<span>Astravia</span>
						</Link>
						<p className="footer__brand-desc">
							{zh
								? "开源、本地优先的 AI Agent 工作台——模型与密钥自配，数据留在本机。"
								: "An open-source, local-first AI agent workbench. Bring your own models and keys; your data stays on your machine."}
						</p>
						<ul className="footer__social" aria-label={zh ? "项目入口" : "Project links"}>
							<li>
								<ExternalLink href="https://github.com/maomaochong-ai/open-astravia" ariaLabel="GitHub">
									<Icon.GitHub />
								</ExternalLink>
							</li>
							<li>
								<ExternalLink href="https://github.com/maomaochong-ai/astravia/issues" ariaLabel="Issues">
									<Icon.Issue />
								</ExternalLink>
							</li>
							<li>
								<a href="mailto:hello@astravia.dev" aria-label={zh ? "邮件联系" : "Email us"}>
									<Icon.Mail />
								</a>
							</li>
						</ul>
					</div>

					<nav className="footer__links" aria-label={zh ? "页脚导航" : "Footer navigation"}>
						<div className="footer__link-group">
							<p className="footer__link-heading">{zh ? "产品" : "Product"}</p>
							<ul>
								<li>
									<Link to="/">{zh ? "产品" : "Product"}</Link>
								</li>
								<li>
									<Link to="/features">{zh ? "功能" : "Features"}</Link>
								</li>
								<li>
									<Link to="/download">{zh ? "下载" : "Download"}</Link>
								</li>
							</ul>
						</div>
						<div className="footer__link-group">
							<p className="footer__link-heading">{zh ? "资源" : "Resources"}</p>
							<ul>
								<li>
									<ExternalLink href="https://docs.astravia.dev">{zh ? "文档" : "Docs"}</ExternalLink>
								</li>
								<li>
									<ExternalLink href="https://github.com/maomaochong-ai/open-astravia">{zh ? "开源" : "Source"}</ExternalLink>
								</li>
								<li>
									<ExternalLink href="https://github.com/maomaochong-ai/astravia/releases">{zh ? "更新日志" : "Changelog"}</ExternalLink>
								</li>
							</ul>
						</div>
						<div className="footer__link-group">
							<p className="footer__link-heading">{zh ? "关于" : "About"}</p>
							<ul>
								<li>
									<Link to="/about">{zh ? "关于 Astravia" : "About Astravia"}</Link>
								</li>
								<li>
									<ExternalLink href="https://github.com/maomaochong-ai/astravia/issues/new">{zh ? "联系我们" : "Contact us"}</ExternalLink>
								</li>
								<li>
									<ExternalLink href="https://github.com/maomaochong-ai/astravia/blob/main/LICENSE">Apache-2.0</ExternalLink>
								</li>
							</ul>
						</div>
					</nav>

					<div className="footer__community">
						<p className="footer__link-heading">{zh ? "社群" : "Community"}</p>
						<div className="qr-row">
							<a
								className="qr-card"
								href="/community/qq-group.png"
								target="_blank"
								rel="noopener noreferrer"
								aria-label={zh ? "查看 QQ 群官方海报" : "Open the QQ group poster"}
							>
								<span className="qr-card__plate">
									<img src="/community/qr-qq.png" width="528" height="528" alt={zh ? "QQ 官方群二维码" : "QQ group QR code"} loading="lazy" decoding="async" />
								</span>
								<span className="qr-card__label">
									<i className="qr-card__dot qr-card__dot--qq" aria-hidden="true" />
									{zh ? "QQ 群" : "QQ group"}
								</span>
							</a>
							<a
								className="qr-card"
								href={wechatPoster}
								target="_blank"
								rel="noopener noreferrer"
								aria-label={zh ? "查看微信群官方海报" : "Open the WeChat group poster"}
							>
								<span className="qr-card__plate">
									<img src="/community/qr-wechat.png" width="784" height="784" alt={zh ? "微信官方群二维码" : "WeChat group QR code"} loading="lazy" decoding="async" />
								</span>
								<span className="qr-card__label">
									<i className="qr-card__dot qr-card__dot--wechat" aria-hidden="true" />
									{zh ? "微信群" : "WeChat group"}
								</span>
							</a>
						</div>
					</div>
				</div>

				<div className="footer__bottom">
					<p>© {year} Astravia · Apache-2.0</p>
					<p>{zh ? "一切跑在你自己的机器上。" : "Everything runs on your own machine."}</p>
				</div>
			</div>
		</footer>
	);
}

/** 页面骨架：导航 + 主内容 + 页脚，滚动显现也在这里统一挂载。
 *
 * 首页的页脚由收尾段自己渲染（它在页面内部压住插图，和正文同一套滚动布局），
 * 其余页面沿用这里统一挂载的页脚。
 */
export function Layout({ children }: { children: React.ReactNode }) {
	const path = useRoutePath();
	const { lang } = useLang();
	useReveal(path);
	return (
		<>
			<a className="skip" href="#main">
				{lang === "zh" ? "跳到主要内容" : "Skip to main content"}
			</a>
			<SiteHeader />
			<main id="main">{children}</main>
			{path !== "/" && <SiteFooter />}
		</>
	);
}
