import { useEffect, useState } from "react";

import { resolveDownloadTarget, type DownloadTarget } from "../lib/download-target";
import { resolveMobileInstall, resolveMobilePlatform } from "../lib/mobile-install";
import { Icon } from "../app/ui";
import { type LocalizedText, useLang } from "../app/lang";

// 必须与 GitHub Release v<版本> 上真实存在的资产一致：先发布 Release、再改这里；顺序反了
// 用户点下载就是 404。R2 镜像恢复前，下载入口直接走 Release，保证按钮可用。
export const DOWNLOAD_VERSION = "0.6.55";

const BASE = `https://github.com/maomaochong-ai/open-astravia/releases/download/v${DOWNLOAD_VERSION}`;

/** 产物标签里只有「平台 / 架构 / 格式」这类专有名词，中英一致，只有少数带说明的才需要译。 */
const OTHERS: { label: LocalizedText; href: string; rec?: boolean }[] = [
	{ label: { zh: "macOS Apple Silicon · DMG", en: "macOS Apple Silicon · DMG" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-arm64.dmg`, rec: true },
	{ label: { zh: "macOS Apple Silicon · ZIP", en: "macOS Apple Silicon · ZIP" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-arm64-mac.zip` },
	{ label: { zh: "macOS Intel · DMG", en: "macOS Intel · DMG" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}.dmg` },
	{ label: { zh: "macOS Intel · ZIP", en: "macOS Intel · ZIP" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-mac.zip` },
	{ label: { zh: "Windows x64 · Inno Setup", en: "Windows x64 · Inno Setup" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-win-x64.exe`, rec: true },
	{ label: { zh: "Windows x64 · MSI", en: "Windows x64 · MSI" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-win-x64.msi` },
	{ label: { zh: "Windows x64 · ZIP", en: "Windows x64 · ZIP" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-win-x64.zip` },
	{ label: { zh: "Linux x64 · AppImage", en: "Linux x64 · AppImage" }, href: `${BASE}/Astravia-${DOWNLOAD_VERSION}.AppImage`, rec: true },
	{ label: { zh: "Linux x64 · DEB", en: "Linux x64 · DEB" }, href: `${BASE}/astravia_${DOWNLOAD_VERSION}_amd64.deb` },
	{ label: { zh: "Linux x64 · RPM", en: "Linux x64 · RPM" }, href: `${BASE}/astravia-${DOWNLOAD_VERSION}.x86_64.rpm` },
];

type UserAgentData = { getHighEntropyValues?: (hints: readonly string[]) => Promise<{ architecture?: string }> };

function uaData(): UserAgentData | undefined {
	return (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
}

/** 按设备给出推荐产物；Chromium 能报真实架构，拿不到时先按 Apple 芯片落地。 */
function useDownloadTarget(): DownloadTarget {
	const userAgent = navigator.userAgent;
	const canReadArch = typeof uaData()?.getHighEntropyValues === "function";
	const [target, setTarget] = useState<DownloadTarget>(() =>
		resolveDownloadTarget({ userAgent }, { version: DOWNLOAD_VERSION, intelHint: !canReadArch }),
	);

	useEffect(() => {
		if (!canReadArch) return;
		let alive = true;
		uaData()
			?.getHighEntropyValues?.(["architecture"])
			.then((values) => {
				if (!alive) return;
				setTarget(resolveDownloadTarget({ userAgent, architectureHint: values?.architecture }, { version: DOWNLOAD_VERSION }));
			})
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [canReadArch, userAgent]);

	return target;
}

const PROVIDERS: [string, string][] = [
	["openai", "OpenAI"],
	["ollama", "Ollama"],
	["kimi", "Kimi"],
	["grok", "Grok"],
	["mistral", "Mistral"],
	["doubao", "豆包"],
	["minimax", "MiniMax"],
	["zai", "Z.ai"],
];

function Hero() {
	const { lang } = useLang();
	const zh = lang === "zh";
	const target = useDownloadTarget();
	const [othersOpen, setOthersOpen] = useState(false);

	// 下载目标文案随语言切换：lib 里的标签是中文的，英文时在这里覆盖。
	const primaryLabel = zh
		? target.label
		: target.os === "mobile"
			? "See mobile install"
			: target.label;

	return (
		<section className="dl-hero">
			<div className="hero__grid" aria-hidden="true" />
			<div className="page-hero__glow" aria-hidden="true" />
			<div className="wrap dl-hero__inner">
				{/* 服务商图标排成一道弧线压在标题上方：参考站用这组图标当首屏的唯一装饰 */}
				<ul className="dl-arc" aria-label={zh ? "支持的模型服务商" : "Supported model providers"}>
					{PROVIDERS.map(([file, alt]) => (
						<li key={alt}>
							<img src={`/download/${file}.webp`} width="30" height="30" alt={alt} loading="lazy" />
						</li>
					))}
				</ul>

				<h1 className="dl-hero__title reveal">{zh ? "下载" : "Download"}</h1>
				<p className="dl-hero__sub reveal">
					{zh
						? "我们会检测你的设备并推荐合适的版本。点击即可下载，或通过箭头选择其他平台。"
						: "We detect your device and suggest the right build. Click to download, or pick another platform below."}
				</p>

				<div className="dl-hero__cta reveal">
					<a className="dl-primary" id="dlPrimary" href={target.href} target="_blank" rel="noopener noreferrer">
						<Icon.Download size={15} />
						<span id="dlPrimaryText">{primaryLabel}</span>
						<span className="dl-primary__switch" aria-hidden="true">
							<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
								<path d="M3 8h13l-3-3" />
								<path d="M21 16H8l3 3" />
							</svg>
						</span>
					</a>
					<p className="dl__version" id="dlPrimaryVersion">
						{target.versionLabel}
					</p>

					<button
						className={othersOpen ? "dl__others-toggle is-open" : "dl__others-toggle"}
						id="dlOthersToggle"
						type="button"
						aria-expanded={othersOpen}
						onClick={() => setOthersOpen(!othersOpen)}
					>
						{zh ? "其他版本" : "Other builds"}
						<Icon.Chevron className="ico-chevron" />
					</button>
					<div className={othersOpen ? "dl__others is-open" : "dl__others"} id="dlOthers">
						<ul className="dl__others-list">
							{OTHERS.map((item) => (
								<li key={item.href}>
									<a className="dl__others-item" href={item.href} target="_blank" rel="noopener noreferrer">
										<span>
											{zh ? item.label.zh : item.label.en}
											{item.rec ? <span className="dl-rec">{zh ? "推荐" : "Recommended"}</span> : null}
										</span>
									</a>
								</li>
							))}
						</ul>
					</div>
				</div>
			</div>
		</section>
	);
}

function Mobile() {
	const { lang } = useLang();
	const zh = lang === "zh";
	const platform = resolveMobilePlatform(navigator.userAgent);
	const ios = resolveMobileInstall("ios");
	const android = resolveMobileInstall(platform === "desktop" ? "desktop" : "android");

	return (
		<section className="band mob-band" id="dlMobile">
			<div className="wrap">
				<header className="section-head reveal">
					<p className="eyebrow">{zh ? "手机端" : "Mobile"}</p>
					<h2 className="display display--sm">{zh ? "手机上接着用同一台电脑" : "Pick up on your phone, from the same computer"}</h2>
					<p className="lede">
						{zh
							? "手机与桌面端用同一套配对协议：桌面上点「手机扫码连接」，手机扫码后就能接着看会话、发指令。两端都免费。"
							: "Mobile and desktop share one pairing protocol. Choose “Connect by QR code” on the desktop, scan it with your phone, and pick the session right back up. Both ends are free."}
					</p>
				</header>

				<div className="mob-grid">
					<article className={platform === "ios" ? "mob-card is-detected reveal" : "mob-card reveal"} data-mob="ios">
						<header className="mob-card__head">
							<h3 className="mob-card__title">iPhone / iPad</h3>
							<p className="mob-card__tag">{zh ? "未上架 App Store" : "Not on the App Store"}</p>
						</header>
						<p className="mob-card__desc">
							{zh
								? "下载 IPA，用你自己的 Apple ID 签名安装。不需要开发者账号，也不必把设备交给别人。系统要求 iOS 26 或更高。"
								: "Download the IPA and sign it with your own Apple ID. No developer account, and your device never leaves your hands. Requires iOS 26 or later."}
						</p>
						<div className="mob-card__cta">
							<a className="btn btn--ghost" id="mobIosHref" href={ios.href}>
								<Icon.Download />
								<span>{zh ? ios.label : "Download IPA"}</span>
							</a>
							<p className="mob-card__meta" id="mobIosMeta">
								{zh ? ios.meta : "IPA · needs your own Apple ID to sign"}
							</p>
						</div>
						<ol className="mob-card__steps">
							<li>{zh ? "把 IPA 下载到电脑。" : "Download the IPA to your computer."}</li>
							<li>
								{zh ? (
									<>
										电脑装 <a href="https://sideloadly.io" target="_blank" rel="noopener noreferrer">Sideloadly</a>，手机连上电脑，填入 Apple ID 后签名安装。
									</>
								) : (
									<>
										Install <a href="https://sideloadly.io" target="_blank" rel="noopener noreferrer">Sideloadly</a> on the computer, plug in the phone, and sign with your Apple ID.
									</>
								)}
							</li>
							<li>{zh ? "免费账号签出的 App 有效期 7 天，到期重签一次即可。" : "Builds signed with a free account last 7 days; re-sign when they expire."}</li>
							<li>{zh ? "打开 App，在桌面上点「手机扫码连接」完成配对。" : "Open the app and pair it via “Connect by QR code” on the desktop."}</li>
						</ol>
					</article>

					<article className={platform === "android" ? "mob-card is-detected reveal" : "mob-card reveal"} data-mob="android">
						<header className="mob-card__head">
							<h3 className="mob-card__title">Android</h3>
							<p className="mob-card__tag">{zh ? "APK 直装" : "Direct APK install"}</p>
						</header>
						<p className="mob-card__desc">
							{zh
								? "下载 APK 直接安装，不需要应用商店。arm64-v8a 架构，Android 8.0 或更高。"
								: "Install the APK directly, no app store involved. arm64-v8a, Android 8.0 or later."}
						</p>
						<div className="mob-card__cta">
							<a className="btn btn--ghost" id="mobAndroidHref" href={android.href}>
								<Icon.Download />
								<span>{zh ? android.label : "Download APK"}</span>
							</a>
							<p className="mob-card__meta" id="mobAndroidMeta">
								{zh ? android.meta : "arm64-v8a · direct install"}
							</p>
						</div>
						<ol className="mob-card__steps">
							<li>{zh ? "用手机浏览器打开本页，下载 APK。" : "Open this page in your phone's browser and download the APK."}</li>
							<li>{zh ? "按系统提示允许「安装未知来源应用」，然后安装。" : "Allow “Install unknown apps” when the system asks, then install."}</li>
							<li>{zh ? "桌面上点「手机扫码连接」，扫码完成配对。" : "Tap “Connect by QR code” on the desktop and scan it to pair."}</li>
						</ol>
					</article>
				</div>
			</div>
		</section>
	);
}

export function DownloadPage() {
	const { lang } = useLang();
	const zh = lang === "zh";

	return (
		<>
			<Hero />

			<Mobile />

			<section className="band band--tight">
				<div className="wrap">
					<header className="section-head reveal">
						<p className="eyebrow">{zh ? "安装与版本" : "Install & versions"}</p>
						<h2 className="display display--sm">
							{zh ? "第一次装上它，可能遇到的几件事" : "A few things that can happen on the first install"}
						</h2>
						<p className="lede">
							{zh
								? "没有付费签名的包会被系统拦一下，这是正常现象；源码一直公开，版本号跟着每次发版走。"
								: "Builds without a paid signature get flagged once — that's expected. The source stays public, and the version number tracks every release."}
						</p>
					</header>

					<div className="dl-faq reveal">
						<div className="dl-faq__col">
							<h3 className="dl-faq__title">{zh ? "装不上 / 被拦下" : "Install blocked"}</h3>
							<dl className="dl-faq__list">
								<div>
									<dt>{zh ? "macOS 提示无法验证开发者" : "macOS says the developer cannot be verified"}</dt>
									<dd>{zh ? "系统设置 → 隐私与安全性，允许一次即可。" : "System Settings → Privacy & Security, then allow it once."}</dd>
								</div>
								<div>
									<dt>{zh ? "Windows SmartScreen 弹窗" : "Windows SmartScreen warning"}</dt>
									<dd>
										{zh
											? "点「更多信息 → 仍要运行」。包未做付费签名，源码可自行核对。"
											: "Click “More info → Run anyway”. The builds are not code-signed with a paid certificate; the source is public."}
									</dd>
								</div>
							</dl>
						</div>
						<div className="dl-faq__col">
							<h3 className="dl-faq__title">{zh ? "版本从哪来" : "Where builds come from"}</h3>
							<dl className="dl-faq__list">
								<div>
									<dt>{zh ? `当前 v${DOWNLOAD_VERSION}` : `Current v${DOWNLOAD_VERSION}`}</dt>
									<dd>{zh ? "每次发版同步更新本页与 GitHub Releases。" : "Every release updates this page and GitHub Releases together."}</dd>
								</div>
								<div>
									<dt>{zh ? "想找旧版本" : "Looking for older versions"}</dt>
									<dd>
										{zh ? (
											<>
												在 <a href="https://github.com/maomaochong-ai/astravia/releases" target="_blank" rel="noopener noreferrer">Releases</a> 查看变更与历史产物。
											</>
										) : (
											<>
												See <a href="https://github.com/maomaochong-ai/astravia/releases" target="_blank" rel="noopener noreferrer">Releases</a> for changelogs and past builds.
											</>
										)}
									</dd>
								</div>
							</dl>
						</div>
					</div>
				</div>
			</section>
		</>
	);
}
