import { Button } from "@astravia-org/ui";
import { CheckboxField, InputField, MotionSelect, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";
import { SETTINGS_SECTION } from "../registry";
import { CustomImageModelsDrawer } from "./CustomImageModelsDrawer";
import type { CustomImageModelDraft } from "./useCustomImageProvidersModel";
import {
	AUTO_IMAGE_PROVIDER_ID,
	type ImageGenerationProviderOption,
	type ImageGenerationSettingsModel,
	MODEL_CHOICE_IMAGE_PROVIDER_ID,
} from "./useImageGenerationSettingsModel";

/** 下拉里至少有一个具体服务/模型可选（跳过自动选择与由 Agent 选择两个哨兵项）。 */
function hasSelectableProvider(options: readonly ImageGenerationProviderOption[]): boolean {
	return options.some(
		(option) => option.value !== AUTO_IMAGE_PROVIDER_ID && option.value !== MODEL_CHOICE_IMAGE_PROVIDER_ID,
	);
}

function CustomModelsField({
	model,
	models,
}: {
	model: ImageGenerationSettingsModel["custom"];
	models: readonly CustomImageModelDraft[];
}): JSX.Element {
	const { fetched, labels } = model;
	return (
		<div role="group" aria-label={labels.models} className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-3">
				<span className="text-[12px] font-medium text-muted-foreground">{labels.models}</span>
				<div className="flex shrink-0 gap-2">
					<Button
						variant="field"
						size="sm"
						type="button"
						disabled={!fetched.canStart}
						title={fetched.canStart ? undefined : labels.fetchModelsHint}
						onClick={fetched.start}
					>
						{labels.fetchModels}
					</Button>
					<Button variant="field" size="sm" type="button" onClick={model.addModel}>
						{labels.addModel}
					</Button>
				</div>
			</div>
			{models.map((item) => (
				<div
					key={item.key}
					role="group"
					aria-label={item.id || labels.model}
					className="flex flex-wrap items-center gap-x-4 gap-y-2"
				>
					<div className="min-w-[180px] flex-1">
						<InputField
							value={item.id}
							onChange={(id) => model.updateModel(item.key, { id })}
							placeholder="gpt-image-1"
							aria-label={labels.model}
						/>
					</div>
					<CheckboxField
						checked={item.supportsTextToImage}
						onChange={(supportsTextToImage) => model.updateModel(item.key, { supportsTextToImage })}
						label={labels.supportsTextToImage}
					/>
					<CheckboxField
						checked={item.supportsImageToImage}
						onChange={(supportsImageToImage) => model.updateModel(item.key, { supportsImageToImage })}
						label={labels.supportsImageToImage}
					/>
					<Button
						variant="ghost"
						size="icon-sm"
						type="button"
						aria-label={labels.removeModel}
						title={labels.removeModel}
						onClick={() => model.removeModel(item.key)}
					>
						<span aria-hidden="true" className="icon-[solar--trash-bin-trash-linear] h-3.5 w-3.5" />
					</Button>
				</div>
			))}
		</div>
	);
}

/** 自定义服务的内联表单：保存前只留在本地 state，API Key 不回显。 */
function CustomProviderForm({ model }: { model: ImageGenerationSettingsModel["custom"] }): JSX.Element | null {
	const { draft, labels } = model;
	if (!draft) return null;
	const field = (title: string, input: JSX.Element): JSX.Element => (
		<label className="flex flex-col gap-1">
			<span className="text-[12px] font-medium text-muted-foreground">{title}</span>
			{input}
		</label>
	);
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
					aria-label={labels.name}
					autoFocus
				/>,
			)}
			{field(
				labels.baseUrl,
				<InputField
					value={draft.baseUrl}
					onChange={(baseUrl) => model.updateDraft({ baseUrl })}
					placeholder="https://api.example.com/v1"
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
			<CustomModelsField model={model} models={draft.models} />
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

/** 自定义服务列表 + 新增入口。表单与列表同处一张卡片，编辑时原地展开。 */
function CustomProviderList({ model }: { model: ImageGenerationSettingsModel["custom"] }): JSX.Element {
	const { labels } = model;
	return (
		<div className="border-t border-border">
			<div className="flex items-center justify-between gap-6 px-5 py-4">
				<div className="min-w-0 flex-1">
					<div className="text-[13px] font-medium text-foreground">{labels.title}</div>
					<div className="mt-0.5 text-[12px] text-muted-foreground">{labels.description}</div>
				</div>
				{!model.draft && (
					<Button variant="field" type="button" onClick={model.startAdd}>
						{labels.add}
					</Button>
				)}
			</div>
			{model.providers.map((provider) => (
				<div key={provider.id} className="flex items-center justify-between gap-4 px-5 py-2.5">
					<div className="min-w-0 flex-1">
						<div className="truncate text-[13px] text-foreground" title={provider.name}>
							{provider.name}
						</div>
						<div
							className="truncate text-[12px] text-muted-foreground"
							title={provider.models.map((item) => item.id).join("\n")}
						>
							{provider.models.map((item) => item.id).join(" · ")}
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
			<CustomProviderForm model={model} />
			<CustomImageModelsDrawer model={model} />
		</div>
	);
}

export function ImageGenerationSettingsSection({ model }: { model: ImageGenerationSettingsModel }): JSX.Element {
	const hasTextToImageOptions = hasSelectableProvider(model.textToImageOptions);
	const hasImageToImageOptions = hasSelectableProvider(model.imageToImageOptions);
	return (
		<div className="mt-6">
			<SettingSection
				title={model.labels.title}
				section={SETTINGS_SECTION["agent-images"]}
				description={model.labels.description}
			>
				{model.loading ? (
					<p className="px-1 py-3 text-[12px] text-muted-foreground">{model.labels.loading}</p>
				) : (
					<>
						<SettingRow
							title={model.labels.textToImage}
							description={hasTextToImageOptions ? undefined : model.labels.noProviders}
						>
							<MotionSelect
								value={model.textToImageRouteId}
								onValueChange={(value) => void model.actions.setTextToImageRoute(value)}
								options={model.textToImageOptions}
								disabled={!hasTextToImageOptions}
								aria-label={model.labels.textToImage}
							/>
						</SettingRow>
						<SettingRow
							title={model.labels.imageToImage}
							description={hasImageToImageOptions ? undefined : model.labels.noProviders}
							border={false}
						>
							<MotionSelect
								value={model.imageToImageRouteId}
								onValueChange={(value) => void model.actions.setImageToImageRoute(value)}
								options={model.imageToImageOptions}
								disabled={!hasImageToImageOptions}
								aria-label={model.labels.imageToImage}
							/>
						</SettingRow>
						<CustomProviderList model={model.custom} />
					</>
				)}
			</SettingSection>
		</div>
	);
}
