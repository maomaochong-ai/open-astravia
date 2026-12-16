import { Button } from "@astravia-org/ui";
import {
	CheckboxField,
	InputField,
	MotionSelect,
	SettingRow,
	SettingSection,
} from "@astravia-org/theme-ui/settings";
import type { VideoGenerationMode } from "@preload/api-types/media.js";
import { SETTINGS_SECTION } from "../registry";
import {
	VIDEO_ROUTE_MODES,
	type VideoGenerationSettingsModel,
	type VideoRouteMode,
} from "./useVideoGenerationSettingsModel";

function providerMissing(options: readonly { value: string }[]): boolean {
	return options.length <= 1;
}

const MODE_LABELS: Record<VideoRouteMode, keyof VideoGenerationSettingsModel["labels"]> = {
	"text-to-video": "text-to-video",
	"image-to-video": "image-to-video",
	"reference-to-video": "reference-to-video",
	"video-to-video": "video-to-video",
};

function CustomVideoProviderForm({ model }: { model: VideoGenerationSettingsModel["custom"] }): JSX.Element | null {
	const { draft, labels } = model;
	if (!draft) return null;
	const field = (title: string, input: JSX.Element): JSX.Element => (
		<label className="flex flex-col gap-1">
			<span className="text-[12px] font-medium text-muted-foreground">{title}</span>
			{input}
		</label>
	);
	const toggleMode = (mode: VideoGenerationMode, checked: boolean) => {
		const next = checked
			? [...new Set([...draft.modes, mode])]
			: draft.modes.filter((candidate) => candidate !== mode);
		model.updateDraft({ modes: next });
	};
	const usesPreservedModels = (draft.preservedModels?.length ?? 0) > 0;
	return (
		<form
			className="flex flex-col gap-3 border-t border-border px-5 py-4"
			onSubmit={(event) => {
				event.preventDefault();
				void model.save();
			}}
		>
			{field(
				labels.name,
				<InputField
					value={draft.name}
					onChange={(name) => model.updateDraft({ name })}
					placeholder={labels.namePlaceholder}
					aria-label={labels.name}
					autoFocus
				/>,
			)}
			{field(
				labels.baseUrl,
				<InputField
					value={draft.baseUrl}
					onChange={(baseUrl) => model.updateDraft({ baseUrl })}
					placeholder="https://api.example.com"
					aria-label={labels.baseUrl}
				/>,
			)}
			{field(
				labels.apiKey,
				<InputField
					type="password"
					value={draft.apiKey}
					onChange={(apiKey) => model.updateDraft({ apiKey })}
					placeholder={draft.hasStoredApiKey ? labels.apiKeyKeepHint : "sk-…"}
					aria-label={labels.apiKey}
				/>,
			)}
			{usesPreservedModels ? (
				<div className="text-[12px] text-muted-foreground">
					{(draft.preservedModels ?? []).map((item) => item.displayName ?? item.modelId).join(" · ")}
				</div>
			) : (
				<>
					{field(
						labels.model,
						<InputField
							value={draft.model}
							onChange={(value) => model.updateDraft({ model: value, preservedModels: undefined })}
							placeholder="doubao-seedance-2-5-260628"
							aria-label={labels.model}
						/>,
					)}
					<label className="flex flex-col gap-1">
						<span className="text-[12px] font-medium text-muted-foreground">{labels.protocol}</span>
						<MotionSelect
							value={draft.protocol}
							onValueChange={(value) =>
								model.updateDraft({ protocol: value as typeof draft.protocol, preservedModels: undefined })
							}
							options={[...model.protocolOptions]}
							aria-label={labels.protocol}
						/>
						<span className="text-[11px] leading-relaxed text-muted-foreground/70">{labels.protocolHint}</span>
					</label>
					<div className="flex flex-wrap items-center gap-x-5 gap-y-2">
						<CheckboxField
							checked={draft.modes.includes("text-to-video")}
							onChange={(checked) => toggleMode("text-to-video", checked)}
							label={labels.supportsTextToVideo}
						/>
						<CheckboxField
							checked={draft.modes.includes("image-to-video")}
							onChange={(checked) => toggleMode("image-to-video", checked)}
							label={labels.supportsImageToVideo}
						/>
						<CheckboxField
							checked={draft.modes.includes("reference-to-video")}
							onChange={(checked) => toggleMode("reference-to-video", checked)}
							label={labels.supportsReferenceToVideo}
						/>
						<CheckboxField
							checked={draft.modes.includes("video-to-video")}
							onChange={(checked) => toggleMode("video-to-video", checked)}
							label={labels.supportsVideoToVideo}
						/>
					</div>
				</>
			)}
			{model.error && (
				<p role="alert" className="text-[12px] text-destructive">
					{model.error}
				</p>
			)}
			<div className="flex justify-end gap-2">
				<Button variant="field" type="button" onClick={model.cancel}>
					{labels.cancel}
				</Button>
				<Button variant="primary" type="submit" disabled={model.saving}>
					{labels.save}
				</Button>
			</div>
		</form>
	);
}

function CustomVideoProviderList({ model }: { model: VideoGenerationSettingsModel["custom"] }): JSX.Element {
	const { labels } = model;
	return (
		<div className="border-t border-border">
			<div className="flex items-center justify-between gap-6 px-5 py-4">
				<div className="min-w-0 flex-1">
					<div className="text-[13px] font-medium text-foreground">{labels.title}</div>
					<div className="mt-0.5 text-[12px] text-muted-foreground">{labels.description}</div>
					{!model.draft && model.templates.length > 0 && (
						<div className="mt-2 flex flex-wrap items-center gap-1.5">
							<span className="text-[11px] text-muted-foreground/70">{labels.serviceTemplate}</span>
							{model.templates.map((template) => (
								<button
									key={template.id}
									type="button"
									onClick={() => model.startAdd(template.id)}
									title={template.summary}
									className="rounded-md border border-border/50 bg-muted/30 px-2 py-0.5 text-[11px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground"
								>
									{template.name}
								</button>
							))}
						</div>
					)}
				</div>
				{!model.draft && (
					<Button variant="field" type="button" onClick={() => model.startAdd()}>
						{labels.add}
					</Button>
				)}
			</div>
			{model.providers.map((provider) => (
				<div key={provider.id} className="flex items-center justify-between gap-4 px-5 py-2.5">
					<div className="min-w-0 flex-1">
						<div className="truncate text-[13px] text-foreground" title={provider.name}>
							{provider.name} · {provider.models.map((item) => item.displayName ?? item.modelId).join(" / ")}
						</div>
						<div className="truncate text-[12px] text-muted-foreground" title={provider.baseUrl}>
							{provider.baseUrl}
						</div>
					</div>
					<div className="flex shrink-0 gap-2">
						<button
							type="button"
							onClick={() => model.startEdit(provider.id)}
							className="h-7 rounded-lg px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							{labels.edit}
						</button>
						<button
							type="button"
							onClick={() => void model.remove(provider.id)}
							className="h-7 rounded-lg px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-destructive"
						>
							{labels.delete}
						</button>
					</div>
				</div>
			))}
			<CustomVideoProviderForm model={model} />
		</div>
	);
}

export function VideoGenerationSettingsSection({
	model,
}: {
	model: VideoGenerationSettingsModel;
}): JSX.Element {
	return (
		<div className="mt-6">
			<SettingSection
				title={model.labels.title}
				section={SETTINGS_SECTION["agent-video"]}
				description={model.labels.description}
			>
				{model.loading ? (
					<p className="px-1 py-3 text-[12px] text-muted-foreground">{model.labels.loading}</p>
				) : (
					<>
						{VIDEO_ROUTE_MODES.map((mode, index) => {
							const missing = providerMissing(model.routeOptions[mode]);
							return (
								<SettingRow
									key={mode}
									title={model.labels[MODE_LABELS[mode]]}
									description={missing ? model.labels.noProviders : undefined}
									border={index < VIDEO_ROUTE_MODES.length - 1}
								>
									<MotionSelect
										value={model.routeValues[mode]}
										onValueChange={(value) => void model.actions.setRoute(mode, value)}
										options={[...model.routeOptions[mode]]}
										aria-label={model.labels[MODE_LABELS[mode]]}
									/>
								</SettingRow>
							);
						})}
						<CustomVideoProviderList model={model.custom} />
					</>
				)}
			</SettingSection>
		</div>
	);
}
