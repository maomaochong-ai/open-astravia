import { useEffect, useState } from "react";
import { ArrowUpRight, Mail, MessageCircle, MessagesSquare } from "lucide-react";

import { useTr } from "../../app/i18n";
import { ExternalLink, Icon, Link } from "../../app/ui";
import { TestFlightCta } from "./TestFlightCta";
import "./social.css";

const REPO_URL = "https://github.com/maomaochong-ai/open-astravia";
const CONTRIBUTORS_GRAPH_URL = "https://github.com/maomaochong-ai/open-astravia/graphs/contributors";
const CONTRIBUTORS_API_URL =
	"https://api.github.com/repos/maomaochong-ai/open-astravia/contributors?per_page=100";
const DISCUSSIONS_URL = "https://github.com/maomaochong-ai/open-astravia/discussions";
const QQ_CHANNEL_URL = "https://pd.qq.com/s/e131nprec?b=9";
const DOCS_URL = "https://docs.astravia.dev";
const RELEASES_URL = "https://github.com/maomaochong-ai/open-astravia/releases";
const MAIL = "perfectyork@163.com";
const MASCOTS = [
	"/mascot/laptop.webp",
	"/mascot/headphones.webp",
	"/mascot/tea.webp",
	"/mascot/dumbbell.webp",
	"/mascot/sleep.webp",
] as const;

/* ---------- 贡献者数据 ---------- */

const CACHE_KEY = "astravia-gh-contributors";
const CACHE_TTL = 60 * 60 * 1000;
/** 首屏最多展示的人数：再多的名字放上去只会把网格拖得很长，完整名单在贡献墙。 */
const MAX_CONTRIBUTORS = 24;
const SKELETON_COUNT = 12;

type Contributor = {
	id: number;
	login: string;
	avatarUrl: string;
	profileUrl: string;
};

type CacheShape = { at: number; list: Contributor[] };

type LoadState =
	| { status: "loading"; list: Contributor[] }
	| { status: "ready"; list: Contributor[] }
	| { status: "error"; list: Contributor[] };

function parseContributor(raw: unknown): Contributor | null {
	if (typeof raw !== "object" || raw === null) return null;
	const record = raw as Record<string, unknown>;
	const { id, login, avatarUrl, profileUrl } = record as Partial<Contributor>;
	if (typeof id !== "number" || typeof login !== "string") return null;
	if (typeof avatarUrl !== "string" || !avatarUrl.startsWith("https://avatars.githubusercontent.com/")) {
		return null;
	}
	if (typeof profileUrl !== "string" || !profileUrl.startsWith("https://github.com/")) return null;
	return { id, login, avatarUrl, profileUrl };
}

/** API 返回的原始条目 → 可安全渲染的贡献者；任何字段不对的条目直接丢掉。 */
function parseApiList(raw: unknown): Contributor[] {
	if (!Array.isArray(raw)) return [];
	const out: Contributor[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) continue;
		const record = item as Record<string, unknown>;
		const parsed = parseContributor({
			id: record.id,
			login: record.login,
			avatarUrl: record.avatar_url,
			profileUrl: record.html_url,
		});
		if (parsed) out.push(parsed);
		if (out.length >= MAX_CONTRIBUTORS) break;
	}
	return out;
}

function readCache(): Contributor[] | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = localStorage.getItem(CACHE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<CacheShape>;
		if (typeof parsed.at !== "number" || Date.now() - parsed.at > CACHE_TTL) return null;
		if (!Array.isArray(parsed.list)) return null;
		const list = parsed.list.map(parseContributor).filter((item): item is Contributor => item !== null);
		return list.length > 0 ? list : null;
	} catch {
		return null;
	}
}

function writeCache(list: Contributor[]) {
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), list } satisfies CacheShape));
	} catch {
		// 隐私模式或存储已满：不缓存也能正常显示
	}
}

/**
 * GitHub 贡献者列表。
 *
 * 未认证 API 每小时只有 60 次，先读 1 小时的本地缓存；SSR 阶段不碰浏览器 API。
 * 请求失败、被限流或返回空列表都落到 error，由界面给出降级文案与贡献墙链接，
 * 不假装有数据，也不写死人数。
 */
function useContributors(): LoadState {
	const [state, setState] = useState<LoadState>({ status: "loading", list: [] });

	useEffect(() => {
		const cached = readCache();
		if (cached) {
			setState({ status: "ready", list: cached });
			return;
		}

		let alive = true;
		const controller = new AbortController();
		const timer = window.setTimeout(() => controller.abort(), 8000);

		fetch(CONTRIBUTORS_API_URL, {
			signal: controller.signal,
			headers: { Accept: "application/vnd.github+json" },
		})
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
			.then((data: unknown) => {
				if (!alive) return;
				const list = parseApiList(data);
				if (list.length === 0) {
					setState({ status: "error", list: [] });
					return;
				}
				setState({ status: "ready", list });
				writeCache(list);
			})
			.catch(() => {
				if (alive) setState({ status: "error", list: [] });
			})
			.finally(() => window.clearTimeout(timer));

		return () => {
			alive = false;
			window.clearTimeout(timer);
			controller.abort();
		};
	}, []);

	return state;
}

/* ---------- A. 贡献者 ---------- */

export function HomeContributors() {
	const t = useTr();
	const { status, list } = useContributors();

	return (
		<section id="contributors" data-section="contributors" className="contrib-band host-theme" aria-labelledby="contributors-title">
			<div className="wrap">
				<header className="section-head section-head--center">
					<p className="eyebrow">Astravia</p>
					<h2 id="contributors-title" className="display display--md">
						{t("把 Astravia 一起做出来的人")}
					</h2>
					<p className="lede lede--center">{t("开源社区的每一位贡献者，都值得被看见。")}</p>
				</header>

				<div className="contrib-grid" aria-busy={status === "loading"}>
					{status === "loading" && (
						<>
							<span className="sr-only">{t("正在加载贡献者")}</span>
							{Array.from({ length: SKELETON_COUNT }, (_, index) => (
								<span className="contrib-skel" key={index} aria-hidden="true" />
							))}
						</>
					)}

					{status === "ready" && (
						<ul className="contrib-list">
							{list.map((person) => (
								<li className="contrib-item" key={person.id}>
									<ExternalLink
										href={person.profileUrl}
										className="contrib-avatar"
										ariaLabel={`${t("访问 GitHub 主页")}: ${person.login}`}
									>
										<img
											src={person.avatarUrl}
											alt={person.login}
											width="56"
											height="56"
											loading="lazy"
											decoding="async"
										/>
									</ExternalLink>
								</li>
							))}
						</ul>
					)}

					{status === "error" && (
						<p className="contrib-fallback">{t("贡献者列表暂时没加载出来，去 GitHub 贡献墙看看。")}</p>
					)}
				</div>

				<div className="contrib-more">
					<ExternalLink href={CONTRIBUTORS_GRAPH_URL} className="btn btn--ghost contrib-more__btn">
						<span>{t("去贡献墙")}</span>
						<Icon.Arrow size={14} />
					</ExternalLink>
				</div>
			</div>
		</section>
	);
}

/* ---------- B. 社区 ---------- */

export function HomeCommunity() {
	const t = useTr();

	return (
		<section id="community" data-section="community" className="comm-band host-theme" aria-labelledby="community-title">
			<div className="wrap comm-inner">
				<header className="section-head section-head--center">
					<h2 id="community-title" className="display display--md">
						{t("进社区和大家碰个头")}
					</h2>
					<p className="lede lede--center">
						{t("用着顺手、遇到卡点，或者做了新的技能和插件，都欢迎来聊。")}
					</p>
				</header>

				<ExternalLink href={QQ_CHANNEL_URL} className="comm-card">
					<span className="comm-card__icon" aria-hidden="true">
						<MessagesSquare size={26} strokeWidth={1.6} />
					</span>
					<span className="comm-card__body">
						<span className="comm-card__title">{t("加入 Astravia 的 QQ 频道")}</span>
						<span className="comm-card__desc">
							{t("把问题、工作流心得和新做的技能插件都带过来，维护者就在群里。")}
						</span>
					</span>
					<span className="comm-card__arrow" aria-hidden="true">
						<ArrowUpRight size={20} strokeWidth={1.7} />
					</span>
				</ExternalLink>

				<div className="comm-links">
					<ExternalLink href={DISCUSSIONS_URL} className="comm-link">
						<MessageCircle size={15} strokeWidth={1.7} aria-hidden="true" />
						<span>{t("来 GitHub Discussions 讨论")}</span>
					</ExternalLink>
					<a href={`mailto:${MAIL}`} className="comm-link">
						<Mail size={15} strokeWidth={1.7} aria-hidden="true" />
						<span>{t("写邮件到 perfectyork@163.com")}</span>
					</a>
				</div>
			</div>
		</section>
	);
}

/* ---------- C. 收尾 + 首页专用页脚 ---------- */

const FOOTER_LINKS = {
	docs: DOCS_URL,
};

export function HomeClosing() {
	const t = useTr();
	const year = new Date().getFullYear();

	return (
		<section data-section="closing" className="closing-band" aria-labelledby="closing-title">
			<div className="closing-scene" aria-hidden="true" />

			<div className="closing-inner">
				<div className="wrap closing-cta">
					<h2 id="closing-title" className="display display--md">
						{t("把下一件事交给 Astravia")}
					</h2>
					<p className="lede lede--center">
						{t("装上客户端，选一个文件夹，说清你想完成什么。想自己构建，源码也一直公开。")}
					</p>
					<div className="closing-actions">
						<Link to="/download" className="btn btn--solid btn--lg">
							<Icon.Download />
							<span>{t("下载客户端")}</span>
						</Link>
						<ExternalLink href={REPO_URL} className="btn btn--ghost btn--lg">
							<Icon.GitHub size={16} />
							<span>{t("去 GitHub 看看")}</span>
						</ExternalLink>
					</div>
				</div>

				<section className="wrap closing-mobile" aria-labelledby="closing-mobile-title">
					<img
						className="closing-mobile__icon"
						src="/logo-m.png"
						width="56"
						height="56"
						alt=""
						loading="lazy"
						decoding="async"
					/>
					<h3 id="closing-mobile-title" className="closing-mobile__title">
						{t("出门在外，也能接手电脑上的任务")}
					</h3>
					<p className="closing-mobile__desc">
						{t("和桌面端配对之后，iPhone 或 iPad 上就能跟进任务进度、接着追问、回复它提出的问题，随时还能喊停。")}
					</p>
					<div className="closing-mobile__cta">
						<TestFlightCta />
					</div>
					<p className="closing-mobile__note">
						{t("TestFlight 公测，需要 iOS / iPadOS 26 及以上")}
					</p>
				</section>

				<figure className="closing-stone-mascot" aria-hidden="true">
					<img
						src="/mascot/hero.webp"
						width="700"
						height="1470"
						alt=""
						loading="lazy"
						decoding="async"
					/>
				</figure>

				<ul className="closing-mascots" aria-hidden="true">
					{MASCOTS.map((src, index) => (
						<li key={src} style={{ "--i": index } as React.CSSProperties}>
							<img src={src} width="260" height="260" alt="" loading="lazy" decoding="async" />
						</li>
					))}
				</ul>
			</div>

			<footer className="hfooter">
				<div className="hfooter__scrim" aria-hidden="true" />
				<div className="hfooter__glow" aria-hidden="true" />
				<div className="wrap hfooter__inner">
					<div className="hfooter__top">
						<nav className="hfooter__nav" aria-label={t("页脚导航")}>
							<ExternalLink href={REPO_URL}>GitHub</ExternalLink>
							<ExternalLink href={FOOTER_LINKS.docs}>{t("文档")}</ExternalLink>
							<ExternalLink href={DISCUSSIONS_URL}>{t("社区讨论")}</ExternalLink>
							<ExternalLink href={QQ_CHANNEL_URL}>{t("QQ 频道")}</ExternalLink>
							<Link to="/download">{t("下载")}</Link>
							<ExternalLink href={RELEASES_URL}>{t("更新日志")}</ExternalLink>
							<Link to="/about">{t("关于")}</Link>
							<a href={`mailto:${MAIL}`}>{t("邮箱")}</a>
						</nav>
					</div>

					<div className="hfooter__bottom">
						<p>© {year} Astravia · Apache-2.0</p>
						<p>{t("一切跑在你自己的机器上。")}</p>
					</div>

				</div>

				<div className="hfooter__wordbox" aria-hidden="true">
					<div className="hfooter__wordmark">
						<span>OPEN-ASTRAVIA</span>
					</div>
				</div>
			</footer>
		</section>
	);
}
