import { useTranslation } from "@astravia-org/plugin-sdk";
import { SettingSection } from "@astravia-org/theme-ui/plugin-ui";
import { Children, Fragment, isValidElement, type JSX, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

/**
 * 使用说明区：这个工作区视图的主体。
 *
 * 它回答的是「我为什么要用它、怎么开口」——插件本身没有可操作的界面，真正的入口是对话框。
 * 所以这里不做假的控件，只做能直接抄走的示例和一眼能读完的能力说明。
 * 分组卡片沿用宿主的 SettingSection，行内排版对齐宿主设置行（13px 标题 / 12px 说明 / px-4 缩进）。
 */

/** 卡片内的行分隔：与宿主设置行一样两端让出 px-4，不贯穿卡片。 */
function Rows({ children }: { children: ReactNode }): JSX.Element {
	return (
		<>
			{Children.toArray(children).map((child, index) => (
				<Fragment key={isValidElement(child) ? child.key : index}>
					{index > 0 ? <div className="mx-4 h-px bg-border/60 dark:bg-border" aria-hidden="true" /> : null}
					{child}
				</Fragment>
			))}
		</>
	);
}

interface Capability {
	key: string;
	titleKey: string;
	bodyKey: string;
}

const CAPABILITIES: readonly Capability[] = [
	{ key: "navigate", titleKey: "guide.cap.navigate.title", bodyKey: "guide.cap.navigate.body" },
	{ key: "interact", titleKey: "guide.cap.interact.title", bodyKey: "guide.cap.interact.body" },
	{ key: "signin", titleKey: "guide.cap.signin.title", bodyKey: "guide.cap.signin.body" },
	{ key: "isolation", titleKey: "guide.cap.isolation.title", bodyKey: "guide.cap.isolation.body" },
];

export function CapabilitiesSection(): JSX.Element {
	const { t } = useTranslation();
	return (
		<SettingSection section={{ id: "browser-capabilities", title: t("guide.capabilities.label") }}>
			<Rows>
				{CAPABILITIES.map((capability) => (
					<div key={capability.key} className="px-4 py-3">
						<h3 className="text-[13px] font-medium text-foreground">{t(capability.titleKey)}</h3>
						<p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{t(capability.bodyKey)}</p>
					</div>
				))}
			</Rows>
		</SettingSection>
	);
}

export function ComparisonSection(): JSX.Element {
	const { t } = useTranslation();
	return (
		<SettingSection section={{ id: "browser-vs-search", title: t("guide.vs.label") }}>
			<p className="px-4 py-3 text-[12px] leading-relaxed text-muted-foreground">{t("guide.vs.body")}</p>
		</SettingSection>
	);
}

const PROMPT_KEYS = ["guide.prompt.read", "guide.prompt.signin", "guide.prompt.form", "guide.prompt.compare"] as const;

/** 复制成功的提示保留 1.6s；用 ref 存 timer 以便卸载时清掉，避免对已卸载组件 setState。 */
const COPIED_FEEDBACK_MS = 1_600;

export function PromptsSection(): JSX.Element {
	const { t } = useTranslation();
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (timer.current !== null) clearTimeout(timer.current);
		};
	}, []);

	const copy = useCallback((key: string, text: string) => {
		// 剪贴板可能因权限或非安全上下文失败；复制不了就静默保持原状，
		// 用户还可以手动选中文本，没必要为此弹一个错误。
		void navigator.clipboard?.writeText(text).then(
			() => {
				setCopiedKey(key);
				if (timer.current !== null) clearTimeout(timer.current);
				timer.current = setTimeout(() => setCopiedKey(null), COPIED_FEEDBACK_MS);
			},
			() => undefined,
		);
	}, []);

	return (
		<SettingSection section={{ id: "browser-prompts", title: t("guide.prompts.label") }}>
			<p className="px-4 pt-3 pb-1 text-[12px] text-muted-foreground">{t("guide.prompts.hint")}</p>
			<div className="flex flex-col gap-px p-1.5">
				{PROMPT_KEYS.map((key) => {
					const text = t(key);
					return (
						// 整行可点即复制：悬停底色与宿主列表行一致。
						<button
							key={key}
							type="button"
							className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-start outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/50"
							onClick={() => copy(key, text)}
						>
							<span className="min-w-0 flex-1 text-[13px] leading-relaxed text-foreground">{text}</span>
							<span className="shrink-0 pt-0.5 text-[12px] text-muted-foreground">
								{copiedKey === key ? t("guide.copied") : t("guide.copy")}
							</span>
						</button>
					);
				})}
			</div>
		</SettingSection>
	);
}

const CLI_KEYS = [
	"guide.cli.direct",
	"guide.cli.independent",
	"guide.cli.accounts",
	"guide.cli.upstream",
] as const;

export function CliSection(): JSX.Element {
	const { t } = useTranslation();
	return (
		<SettingSection section={{ id: "browser-cli", title: t("guide.cli.label") }}>
			<Rows>
				{CLI_KEYS.map((key) => (
					<p key={key} className="px-4 py-2.5 text-[12px] leading-relaxed text-foreground">
						{t(key)}
					</p>
				))}
				<p className="px-4 py-2.5 text-[12px] leading-relaxed text-muted-foreground">{t("guide.cli.hint")}</p>
			</Rows>
		</SettingSection>
	);
}
