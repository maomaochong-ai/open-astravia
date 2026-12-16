import { useTranslation } from "@astravia-org/plugin-sdk";
import { type JSX, useState } from "react";
import { presetInstruction, presetName, type OptimizePreset } from "./settings";

function newPresetId(): string {
	return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** 原地编辑的字段：平时就是一行字，悬停浮出浅底，聚焦时换成输入框的底色。 */
const INLINE_FIELD =
	"-mx-1.5 w-[calc(100%+0.75rem)] rounded-md bg-transparent px-1.5 outline-none transition-colors placeholder:text-muted-foreground/40 hover:bg-accent/50 focus:bg-secondary";

function PresetRow({
	preset,
	index,
	autoFocus,
	onChange,
	onRemove,
}: {
	readonly preset: OptimizePreset;
	readonly index: number;
	readonly autoFocus: boolean;
	readonly onChange: (next: OptimizePreset) => void;
	readonly onRemove: () => void;
}): JSX.Element {
	const { t } = useTranslation();
	// 内置方向的文案现取；用户改过就显示改过的。输入框里给的是「当前看到的文字」，
	// 一旦用户编辑就写成自己的文案，清空则回到内置译文。
	return (
		<li className="group flex items-start gap-3 px-4 py-2.5">
			<span className="w-5 shrink-0 pt-[5px] text-[11px] font-medium tabular-nums text-muted-foreground/50" aria-hidden>
				{String(index + 1).padStart(2, "0")}
			</span>
			<div className="flex min-w-0 flex-1 flex-col">
				<input
					value={presetName(preset, t)}
					onChange={(event) => onChange({ ...preset, name: event.target.value })}
					// biome-ignore lint/a11y/noAutofocus: 刚点了「添加选项」，光标理应落在新的这一项上。
					autoFocus={autoFocus}
					placeholder={t("settings.presetNamePlaceholder")}
					aria-label={t("settings.presetName")}
					className={`${INLINE_FIELD} h-7 text-[13px] font-medium text-foreground`}
				/>
				<textarea
					value={presetInstruction(preset, t)}
					onChange={(event) => onChange({ ...preset, instruction: event.target.value })}
					rows={1}
					placeholder={t("settings.presetInstructionPlaceholder")}
					aria-label={t("settings.presetInstruction")}
					// 随内容长高，不出现滚动条，也不需要拖拽角。
					className={`${INLINE_FIELD} field-sizing-content min-h-7 resize-none py-1 text-[12px] leading-relaxed text-muted-foreground focus:text-foreground`}
				/>
			</div>
			<button
				type="button"
				title={t("settings.removePreset")}
				aria-label={t("settings.removePreset")}
				onClick={onRemove}
				// 只在悬停这一行或键盘停在它上面时出现，平时不打扰阅读。
				className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none transition-[opacity,background-color,color] group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 focus-visible:bg-accent"
			>
				<span className="icon-[solar--trash-bin-minimalistic-linear] size-4" aria-hidden />
			</button>
		</li>
	);
}

/** 选项优化的方向清单：每项一行，名称与指引原地编辑，末尾一行添加。放在 SettingSection 卡片里用。 */
export function PresetList({
	presets,
	onChange,
}: {
	readonly presets: readonly OptimizePreset[];
	readonly onChange: (next: OptimizePreset[]) => void;
}): JSX.Element {
	const { t } = useTranslation();
	const [addedId, setAddedId] = useState<string | null>(null);
	return (
		<div className="py-1.5">
			{presets.length > 0 ? (
				<ul>
					{presets.map((preset, index) => (
						<PresetRow
							key={preset.id}
							preset={preset}
							index={index}
							autoFocus={preset.id === addedId}
							onChange={(next) => onChange(presets.map((entry) => (entry.id === preset.id ? next : entry)))}
							onRemove={() => onChange(presets.filter((entry) => entry.id !== preset.id))}
						/>
					))}
				</ul>
			) : null}
			<button
				type="button"
				onClick={() => {
					const id = newPresetId();
					setAddedId(id);
					onChange([...presets, { id, name: "", instruction: "" }]);
				}}
				className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[12px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
			>
				<span className="flex w-5 shrink-0 justify-start" aria-hidden>
					<span className="icon-[solar--add-circle-linear] size-4" />
				</span>
				{t("settings.addPreset")}
			</button>
		</div>
	);
}
