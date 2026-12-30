import type { AddMarketplaceSourceInput, GitHubPluginCandidate, GitHubSkillCandidate } from "@preload/api";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePluginI18n } from "../../plugins/runtime/plugin-i18n";
import {
	type GitHubInstallModel,
	gitHubInstallErrorText,
	isSelectablePlugin,
	isSelectableSkill,
	useGitHubInstallModel,
} from "../hooks/useGitHubInstallModel";
import { resolveBlockReason } from "../lib/ability-source-presentation";
import { AbilityIcon } from "./AbilityIcon";
import { PluginPackageInstallStage } from "./PluginPackageInstallStage";

const ADDRESS_EXAMPLES = ["owner/repo", "github.com/owner/repo/tree/main/plugins/demo", "github.com/owner/repo/releases/tag/v1.0.0"];

export interface GitHubBuildRequest {
	name: string;
	url: string;
	directory?: string;
}

/** 语言包里查不到时会得到裸的 `%key%`，不如显示插件标识。 */
function usePreviewText(): (preview: GitHubPluginCandidate["preview"], raw: string | undefined) => string | undefined {
	const resolve = usePluginI18n();
	return (preview, raw) => {
		const text = raw ? resolve(preview, raw) : undefined;
		return text && raw !== `%${text}%` ? text : undefined;
	};
}

function CandidateRow({
	icon,
	type,
	title,
	meta,
	note,
	noteTone = "muted",
	control,
	children,
}: {
	icon?: string;
	type: "plugin" | "skill";
	title: string;
	meta: readonly (string | undefined)[];
	note?: string;
	noteTone?: "muted" | "danger";
	/** 可勾选时整行都是点击区域。 */
	control?: { checked: boolean; disabled: boolean; onToggle: () => void };
	children?: ReactNode;
}): JSX.Element {
	const body = (
		<>
			<AbilityIcon icon={icon} type={type} className="h-9 w-9" iconClassName="h-4.5 w-4.5" />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[13px] font-medium text-foreground" title={title}>
					{title}
				</span>
				<span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
					{meta.filter(Boolean).join(" · ")}
				</span>
				{note ? (
					<span
						className={cn(
							"mt-0.5 line-clamp-2 break-words text-[11px] leading-relaxed",
							noteTone === "danger" ? "text-destructive" : "text-muted-foreground/70",
						)}
					>
						{note}
					</span>
				) : null}
			</span>
		</>
	);
	return (
		<li className="px-2">
			{control ? (
				<label
					className={cn(
						"flex items-center gap-3 rounded-xl px-3 py-2 transition-colors",
						control.disabled ? "opacity-60" : "cursor-pointer hover:bg-foreground/[0.04]",
					)}
				>
					{body}
					<input
						type="checkbox"
						className="h-4 w-4 shrink-0 accent-primary"
						aria-label={title}
						checked={control.checked}
						disabled={control.disabled}
						onChange={control.onToggle}
					/>
				</label>
			) : (
				<div className="flex items-center gap-3 px-3 py-2">
					{body}
					{children}
				</div>
			)}
		</li>
	);
}

function InstalledMark(): JSX.Element {
	const { t } = useTranslation("abilities");
	return (
		<span className="flex shrink-0 items-center gap-1.5 text-[12px] text-emerald-600 dark:text-emerald-400">
			<span aria-hidden className="icon-[solar--check-circle-linear] h-3.5 w-3.5" />
			{t("status.installed")}
		</span>
	);
}

function PluginRow({
	candidate,
	model,
	onBuild,
}: {
	candidate: GitHubPluginCandidate;
	model: GitHubInstallModel;
	onBuild: () => void;
}): JSX.Element {
	const { t, i18n } = useTranslation("abilities");
	const text = usePreviewText();
	const { preview, status, key } = candidate;
	const row = {
		icon: preview.iconUrl,
		type: "plugin" as const,
		title: text(preview, preview.name) ?? preview.id,
		meta: [t("type.plugin"), `v${preview.version}`, candidate.releaseTag ?? candidate.directory],
	};
	if (model.installed.has(key)) {
		return (
			<CandidateRow {...row}>
				<InstalledMark />
			</CandidateRow>
		);
	}
	if (isSelectablePlugin(candidate)) {
		return (
			<CandidateRow
				{...row}
				note={model.failures.get(key) ?? text(preview, preview.description)}
				noteTone={model.failures.has(key) ? "danger" : "muted"}
				control={{
					checked: model.selected.has(key),
					disabled: model.phase !== "ready",
					onToggle: () => model.toggle(key),
				}}
			/>
		);
	}
	if (status === "source-only" && !preview.blocked) {
		return (
			<CandidateRow {...row} note={t("github.sourceOnly")}>
				<Button variant="secondary" size="xs" className="shrink-0" onClick={onBuild}>
					{t("github.build")}
				</Button>
			</CandidateRow>
		);
	}
	const reason =
		status === "blocked"
			? resolveBlockReason({ reason: candidate.blockReason }, i18n.language) || t("github.blocked")
			: t(preview.blocked === "system-plugin" ? "plugin.package.blockedSystem" : "plugin.package.blockedApi");
	return <CandidateRow {...row} note={reason} noteTone={status === "blocked" ? "danger" : "muted"} />;
}

function SkillRow({ candidate, model }: { candidate: GitHubSkillCandidate; model: GitHubInstallModel }): JSX.Element {
	const { t } = useTranslation("abilities");
	const { key } = candidate;
	const row = {
		type: "skill" as const,
		title: candidate.title ?? candidate.name,
		meta: [t("type.skill"), candidate.version && `v${candidate.version}`, candidate.directory],
	};
	if (model.installed.has(key)) {
		return (
			<CandidateRow {...row}>
				<InstalledMark />
			</CandidateRow>
		);
	}
	if (!isSelectableSkill(candidate)) return <CandidateRow {...row} note={t("github.skillConflict")} />;
	const failure = model.failures.get(key);
	return (
		<CandidateRow
			{...row}
			note={failure ?? (candidate.status === "replace" ? t("github.skillReplace") : candidate.description)}
			noteTone={failure ? "danger" : "muted"}
			control={{
				checked: model.selected.has(key),
				disabled: model.phase !== "ready",
				onToggle: () => model.toggle(key),
			}}
		/>
	);
}

/** 用户自己给地址安装：不要求作者进社区索引，也不要求仓库只放 Astravia 的东西。 */
export function GitHubInstallStage({
	onClose,
	onInstalled,
	onDone,
	onAddSource,
	onBuild,
}: {
	onClose: () => void;
	onInstalled: () => void;
	onDone: () => void;
	onAddSource: (input: AddMarketplaceSourceInput) => Promise<void>;
	/** 仓库里只有源码：交给 Agent 在对话里构建。 */
	onBuild: (request: GitHubBuildRequest) => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const text = usePreviewText();
	const inputRef = useRef<HTMLInputElement>(null);
	const model = useGitHubInstallModel({ onInstalled, onDone });
	const [source, setSource] = useState<{ status: "idle" | "adding" | "added"; error?: string }>({ status: "idle" });
	const { inspection, phase, pendingPlugin } = model;

	if (inspection && pendingPlugin) {
		return (
			<PluginPackageInstallStage
				key={pendingPlugin.key}
				source={{
					path: pendingPlugin.preview.path,
					details: [
						inspection.repository,
						...(pendingPlugin.releaseTag || pendingPlugin.directory
							? [pendingPlugin.releaseTag ?? pendingPlugin.directory ?? ""]
							: []),
					],
					trustNotice: t("github.notice", { repository: inspection.repository }),
					install: model.installPendingPlugin,
					onClose: model.finishPendingPlugin,
				}}
			/>
		);
	}

	const busy = phase === "installing";
	const remaining = [...model.selected].filter((key) => !model.installed.has(key)).length;
	const empty =
		inspection && !inspection.marketplace && inspection.plugins.length + inspection.skills.length === 0;
	const addSource = (): void => {
		if (!inspection) return;
		setSource({ status: "adding" });
		onAddSource({ repository: inspection.url }).then(
			() => setSource({ status: "added" }),
			(reason: unknown) => setSource({ status: "idle", error: gitHubInstallErrorText(reason) }),
		);
	};

	return (
		<Dialog.Root
			open
			onOpenChange={(next) => {
				if (!next && !busy) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("common:actions.close")}
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					inputRef.current?.focus();
				}}
				artwork={
					<div className="flex w-[min(520px,calc(100vw-64px))] flex-col overflow-hidden rounded-[22px] bg-muted dark:bg-white/[0.05]">
						<form
							className="relative p-5"
							onSubmit={(event) => {
								event.preventDefault();
								if (!busy && phase !== "inspecting") model.inspect();
							}}
						>
							<span
								aria-hidden
								className="icon-[mdi--github] pointer-events-none absolute top-1/2 left-8 h-4 w-4 -translate-y-1/2 text-muted-foreground"
							/>
							<Input
								ref={inputRef}
								className={cn(INPUT_FILL_CLASS, "h-10 bg-background pl-9 text-[13px] md:text-[13px] dark:bg-background/60")}
								aria-label={t("github.address")}
								placeholder={t("github.placeholder")}
								spellCheck={false}
								autoComplete="off"
								value={model.address}
								disabled={busy}
								readOnly={phase === "inspecting"}
								onChange={(event) => {
									setSource({ status: "idle" });
									model.setAddress(event.target.value);
								}}
							/>
						</form>

						{inspection && !empty ? (
							<ScrollFade
								edges="both"
								fadeSize={24}
								className="max-h-[min(440px,calc(100vh-260px))] overflow-y-auto pb-3"
							>
								<ul aria-label={t("github.results")}>
									{inspection.marketplace ? (
										<CandidateRow
											type="plugin"
											icon="solar:shop-linear"
											title={t("github.marketplace")}
											meta={[inspection.repository]}
											note={source.error ?? t("github.marketplaceHint")}
											noteTone={source.error ? "danger" : "muted"}
										>
											<Button
												variant="secondary"
												size="xs"
												className="shrink-0"
												disabled={source.status !== "idle"}
												onClick={addSource}
											>
												{t(source.status === "added" ? "github.sourceAdded" : "github.addSource")}
											</Button>
										</CandidateRow>
									) : null}
									{inspection.plugins.map((candidate) => (
										<PluginRow
											key={candidate.key}
											candidate={candidate}
											model={model}
											onBuild={() =>
												onBuild({
													name: text(candidate.preview, candidate.preview.name) ?? candidate.preview.id,
													url: inspection.url,
													...(candidate.directory ? { directory: candidate.directory } : {}),
												})
											}
										/>
									))}
									{inspection.skills.map((candidate) => (
										<SkillRow key={candidate.key} candidate={candidate} model={model} />
									))}
								</ul>
							</ScrollFade>
						) : (
							<div className="px-6 pb-6 text-[12px] leading-relaxed text-muted-foreground" aria-live="polite">
								{phase === "inspecting" ? (
									<p className="flex items-center gap-2">
										<span aria-hidden className="icon-[solar--refresh-linear] animate-spin h-3.5 w-3.5 shrink-0" />
										{model.receivedBytes > 0
											? t("github.downloading", { size: (model.receivedBytes / 1024 / 1024).toFixed(1) })
											: t("github.inspecting")}
									</p>
								) : model.error ? (
									<p role="alert" className="break-words text-destructive">
										{model.error}
									</p>
								) : empty ? (
									<p>{t("github.empty")}</p>
								) : (
									<>
										<p>{t("github.examples")}</p>
										<ul className="mt-1.5 flex flex-col gap-1 font-mono text-[11px] text-muted-foreground/70">
											{ADDRESS_EXAMPLES.map((example) => (
												<li key={example}>{example}</li>
											))}
										</ul>
									</>
								)}
							</div>
						)}
						{inspection?.releasesSkipped ? (
							<p className="px-6 pb-5 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
								{t("github.releasesSkipped")}
							</p>
						) : null}
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold tracking-tight text-foreground">
					{t("github.title")}
				</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{inspection && !empty ? t("github.selectHint") : t("github.hint")}
				</Dialog.Description>
				{phase === "inspecting" ? (
					<Button variant="secondary" className="mt-7 w-full" onClick={model.cancelInspection}>
						{t("common:actions.cancel")}
					</Button>
				) : inspection && !empty ? (
					<Button
						variant="primary"
						className="mt-7 w-full"
						disabled={busy || remaining === 0}
						aria-busy={busy}
						onClick={model.install}
					>
						{busy ? t("plugin.package.installing") : t("github.install", { count: remaining })}
					</Button>
				) : (
					<Button
						variant="primary"
						className="mt-7 w-full"
						disabled={!model.address.trim()}
						onClick={model.inspect}
					>
						{t("github.inspect")}
					</Button>
				)}
			</StageDialogContent>
		</Dialog.Root>
	);
}
