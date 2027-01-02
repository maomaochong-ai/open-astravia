import { useEffect, useState } from "react";

import { resolveDownloadTarget, type DownloadTarget } from "../lib/download-target";
import { type LocalizedText, useLang } from "../app/lang";
import { PlatformGlyph, type PlatformKind } from "../app/icons";
import { TestFlightCta } from "./home/TestFlightCta";
import "./home/host/host-theme.css";
import "./download.css";

// 必须与 GitHub Release v<版本> 上真实存在的资产一致：先发布 Release、再改这里；顺序反了
// 用户点下载就是 404。下载入口直接走 Release，不再依赖 R2 订阅。
export const DOWNLOAD_VERSION = "0.6.80";

const BASE = `https://github.com/maomaochong-ai/open-astravia/releases/download/v${DOWNLOAD_VERSION}`;

const REPO_URL = "https://github.com/maomaochong-ai/open-astravia";
const DOCS_URL = "https://docs.astravia.dev";
const SOURCE_URL = "https://github.com/maomaochong-ai/open-astravia#readme";

type OtherBuild = {
	label: LocalizedText;
	meta: string;
	href: string;
	platform: PlatformKind;
};

const OTHERS: OtherBuild[] = [
	{
		label: { zh: "Mac x64（Intel）", en: "Mac x64 (Intel)" },
		meta: `v${DOWNLOAD_VERSION} · DMG`,
		href: `${BASE}/Astravia-${DOWNLOAD_VERSION}.dmg`,
		platform: "apple",
	},
	{
		label: { zh: "Windows x64", en: "Windows x64" },
		meta: `v${DOWNLOAD_VERSION} · Installer`,
		href: `${BASE}/Astravia-${DOWNLOAD_VERSION}-win-x64.exe`,
		platform: "windows",
	},
	{
		label: { zh: "Linux x64（AppImage）", en: "Linux x64 (AppImage)" },
		meta: `v${DOWNLOAD_VERSION} · AppImage`,
		href: `${BASE}/Astravia-${DOWNLOAD_VERSION}.AppImage`,
		platform: "linux",
	},
];

const REQUIREMENTS: { name: string; desc: LocalizedText }[] = [
	{
		name: "macOS",
		desc: {
			zh: "Apple 芯片或 Intel，.dmg 安装包（另有 .zip）。未做付费签名时，首次打开需在「隐私与安全性」里允许一次。",
			en: "Apple silicon or Intel, .dmg installer (also .zip). Unsigned builds need one allow step under Privacy & Security on first launch.",
		},
	},
	{
		name: "Windows",
		desc: {
			zh: "Windows 10 及以上，x64，.exe 安装程序（另有 .msi、.zip）。",
			en: "Windows 10 or later, x64, .exe installer (also .msi and .zip).",
		},
	},
	{
		name: "Linux",
		desc: {
			zh: "AppImage，以及 .deb（Debian / Ubuntu）和 .rpm（Fedora / RHEL）。",
			en: "AppImage, plus .deb (Debian / Ubuntu) and .rpm (Fedora / RHEL).",
		},
	},
];

const INSTALL_TIPS: { name: string; desc: LocalizedText }[] = [
	{
		name: "macOS",
		desc: {
			zh: "打开 .dmg，按提示把 Astravia 拖进「应用程序」。",
			en: "Open the .dmg and drag Astravia into Applications.",
		},
	},
	{
		name: "Windows",
		desc: {
			zh: "安装程序暂未做代码签名，SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」即可。",
			en: "The installer is not code-signed yet, so SmartScreen may warn about an unknown publisher. Choose “More info → Run anyway”.",
		},
	},
	{
		name: "Linux",
		desc: {
			zh: "AppImage 需要先 chmod +x 再运行；.rpm 暂未 GPG 签名，用 dnf install --nogpgcheck 安装。",
			en: "chmod +x the AppImage before running it; .rpm packages are not GPG-signed yet, install with dnf install --nogpgcheck.",
		},
	},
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
				setTarget(
					resolveDownloadTarget(
						{ userAgent, architectureHint: values?.architecture },
						{ version: DOWNLOAD_VERSION },
					),
				);
			})
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [canReadArch, userAgent]);

	return target;
}

function primaryPlatform(target: DownloadTarget): PlatformKind {
	if (target.os === "mobile") return "mobile";
	if (target.os === "windows") return "windows";
	if (target.os === "linux") return "linux";
	return "apple";
}

function primaryLabel(target: DownloadTarget, zh: boolean): string {
	if (target.os === "mobile") return zh ? "查看手机安装方式" : "See mobile install";
	if (target.os === "windows") return "Windows x64";
	if (target.os === "linux") return zh ? "Linux x64（AppImage）" : "Linux x64 (AppImage)";
	if (target.architecture === "x64") return zh ? "Mac x64（Intel）" : "Mac x64 (Intel)";
	return zh ? "Mac Arm64（Apple Silicon）" : "Mac Arm64 (Apple Silicon)";
}

function Hero({ target, zh }: { target: DownloadTarget; zh: boolean }) {
	return (
		<section className="dlp-hero">
			<div className="wrap">
				<h1 className="dlp-title">{zh ? "下载 Astravia" : "Download Astravia"}</h1>
				<p className="dlp-lede">
					{zh
						? "我们会检测你的设备并推荐合适的版本。点击即可下载，或通过箭头选择其他平台。"
						: "We detect your device and suggest the right build. Click to download, or pick another platform below."}
				</p>

				<div className="dlp-grid">
					<div className="dlp-main">
						<div className="dlp-primary-row">
							<div className="dlp-primary-wrap">
								<a
									className="dlp-primary dl-primary"
									id="dlPrimary"
									href={target.href}
									target="_blank"
									rel="noopener noreferrer"
								>
									<PlatformGlyph kind={primaryPlatform(target)} size={18} className="dlp-icon" />
									<span id="dlPrimaryText">{primaryLabel(target, zh)}</span>
								</a>
								<span className="dlp-meta" id="dlPrimaryVersion">
									{target.versionLabel}
								</span>
							</div>
							<div className="dlp-tf">
								<TestFlightCta />
							</div>
						</div>

						<section className="dlp-others" aria-labelledby="other-versions" id="dlOthers">
							<h2 id="dlOthersToggle" className="dlp-h2">
								{zh ? "其他版本" : "Other versions"}
							</h2>
							<ul className="dlp-list">
								{OTHERS.map((item) => (
									<li key={item.href}>
										<a className="dlp-row" href={item.href} target="_blank" rel="noopener noreferrer">
											<PlatformGlyph kind={item.platform} size={18} className="dlp-row__icon" />
											<span>{zh ? item.label.zh : item.label.en}</span>
											<span className="dlp-row__meta">{item.meta}</span>
										</a>
									</li>
								))}
							</ul>
						</section>

						<a className="dlp-link dlp-source" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
							{zh ? "从源码构建" : "Build from source"}
						</a>
					</div>

					<section className="dlp-mobile" id="dlMobile" aria-labelledby="dlp-mobile-title">
						<img className="dlp-mobile__icon" src="/logo-m.png" width="64" height="64" alt="" loading="lazy" decoding="async" />
						<h2 id="dlp-mobile-title" className="dlp-h2">
							{zh ? "在手机上接着用 Astravia" : "Pick up on your phone"}
						</h2>
						<p className="dlp-mobile__desc">
							{zh
								? "和电脑上的 Astravia 配对后，用 iPhone 或 iPad 查看任务进度、继续追问，也能随时叫停。"
								: "Pair with Astravia on your computer to follow task progress, keep asking questions, or stop a run from your iPhone or iPad."}
						</p>
						<p className="dlp-mobile__note">
							{zh
								? "Astravia Remote 公测版，需 iOS / iPadOS 26 及以上"
								: "Astravia Remote beta requires iOS / iPadOS 26 or later"}
						</p>
					</section>
				</div>

				<div className="dlp-info">
					<section>
						<h2 className="dlp-section-title">{zh ? "系统要求" : "System requirements"}</h2>
						<dl className="dlp-dl">
							{REQUIREMENTS.map((item) => (
								<div key={item.name}>
									<dt>{item.name}</dt>
									<dd>{zh ? item.desc.zh : item.desc.en}</dd>
								</div>
							))}
						</dl>
					</section>

					<section>
						<h2 className="dlp-section-title">{zh ? "开始前准备一个模型" : "Bring a model"}</h2>
						<ul className="dlp-bullets">
							<li>
								{zh
									? "填入模型服务的 API Key：内置 DeepSeek、Kimi、Grok、Qwen、GLM、豆包、MiniMax、Z.ai 等预设，也支持任何 OpenAI 兼容端点。"
									: "Enter an API key for your model provider: built-in presets include DeepSeek, Kimi, Grok, Qwen, GLM, Doubao, MiniMax and Z.ai, and any OpenAI-compatible endpoint works too."}
							</li>
							<li>
								{zh
									? "或者连接本地推理服务，例如 Ollama、LM Studio、vLLM。"
									: "Or connect a local inference service such as Ollama, LM Studio or vLLM."}
							</li>
							<li>
								{zh
									? "Astravia 本身免费；模型调用按你和模型服务商的约定计费。"
									: "Astravia itself is free; model usage is billed by your provider."}
							</li>
						</ul>
					</section>

					<section>
						<h2 className="dlp-section-title">{zh ? "安装提示" : "Install notes"}</h2>
						<dl className="dlp-dl">
							{INSTALL_TIPS.map((item) => (
								<div key={item.name}>
									<dt>{item.name}</dt>
									<dd>{zh ? item.desc.zh : item.desc.en}</dd>
								</div>
							))}
						</dl>
					</section>

					<section>
						<h2 className="dlp-section-title">{zh ? "更新" : "Updates"}</h2>
						<p className="dlp-update">
							{zh
								? "Astravia 会在后台检查新版本，也可以在 设置 → 通用 → 检查更新 手动检查，下载完成后重启即可。Windows 的 .msi、.zip 包和源码版本不会自动更新。"
								: "Astravia checks for updates in the background; you can also check manually under Settings → General → Check for Updates, then restart when the download finishes. Windows .msi and .zip builds and source builds do not update automatically."}
						</p>
						<div className="dlp-links">
							<a className="dlp-link" href={DOCS_URL} target="_blank" rel="noopener noreferrer">
								{zh ? "安装与更新文档" : "Install & update docs"}
							</a>
							<a className="dlp-link" href={REPO_URL} target="_blank" rel="noopener noreferrer">
								GitHub
							</a>
						</div>
					</section>
				</div>
			</div>
		</section>
	);
}

export function DownloadPage() {
	const { lang } = useLang();
	const zh = lang === "zh";
	const target = useDownloadTarget();

	return (
		<div className="dlp host-theme">
			<Hero target={target} zh={zh} />
		</div>
	);
}
