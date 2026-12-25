import type { ReactNode } from "react";
import type { MaterialCategory, MaterialPreset } from "./material-presets";

/**
 * (commit 3f9b254a670553b89fbab492ce5c251fd03c7546).
 * Character / style presets use their cover image; palette / composition / rhythm / camera render
 */

const CATEGORY_ICON_CLASS: Record<MaterialCategory, string> = {
	character: "icon-[lucide--user]",
	style: "icon-[lucide--sparkles]",
	palette: "icon-[lucide--palette]",
	composition: "icon-[lucide--layout-grid]",
	rhythm: "icon-[lucide--activity]",
	camera: "icon-[lucide--camera]",
};

export function getMaterialCategoryIconClass(category: MaterialCategory): string {
	return CATEGORY_ICON_CLASS[category];
}

export function MaterialCategoryIcon({
	category,
	className = "block size-3.5 shrink-0",
}: {
	category: MaterialCategory;
	className?: string;
}) {
	return <span className={`${getMaterialCategoryIconClass(category)} ${className}`} aria-hidden="true" />;
}

export interface MaterialVisualPreviewProps {
	preset?: MaterialPreset;
	category: MaterialCategory;
	size?: "xs" | "sm" | "dock" | "md" | "lg";
}

function renderPaletteSvg(swatches: readonly string[]) {
	const list = swatches.slice(0, 4);
	if (list.length === 0) {
		return (
			<svg viewBox="0 0 120 48" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
				<rect x="0" y="0" width="30" height="48" fill="var(--otv-surface-3)" />
				<rect x="30" y="0" width="30" height="48" fill="var(--otv-accent)" />
				<rect x="60" y="0" width="30" height="48" fill="var(--otv-cyan)" />
				<rect x="90" y="0" width="30" height="48" fill="var(--otv-gold)" />
			</svg>
		);
	}
	const colW = 120 / list.length;
	return (
		<svg viewBox="0 0 120 48" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
			{list.map((hex, idx) => (
				<rect key={`${hex}-${idx}`} x={idx * colW} y="0" width={colW + 0.5} height="48" fill={hex} />
			))}
		</svg>
	);
}

function renderCharacterSilhouetteSvg() {
	return (
		<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
			<circle
				cx="60"
				cy="36"
				r="26"
				fill="var(--otv-accent-soft)"
				stroke="var(--otv-accent)"
				strokeWidth="1.2"
				strokeOpacity="0.45"
			/>
			<circle cx="60" cy="28" r="10.5" fill="currentColor" fillOpacity="0.82" />
			<path d="M39 63 C41 49, 49 43, 60 43 C71 43, 79 49, 81 63 Z" fill="currentColor" fillOpacity="0.72" />
			<circle
				cx="60"
				cy="28"
				r="14"
				fill="none"
				stroke="var(--otv-cyan)"
				strokeWidth="1"
				strokeDasharray="3 3"
				strokeOpacity="0.65"
			/>
		</svg>
	);
}

function renderPaletteWheelSvg() {
	return (
		<svg viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true">
			<rect x="0" y="0" width="48" height="48" fill="var(--otv-inset)" />
			<circle cx="24" cy="18" r="10" fill="var(--otv-cyan)" fillOpacity="0.82" />
			<circle cx="17" cy="29" r="10" fill="var(--otv-accent)" fillOpacity="0.8" />
			<circle cx="31" cy="29" r="10" fill="var(--otv-gold)" fillOpacity="0.82" />
			<circle cx="24" cy="25" r="4.5" fill="var(--otv-surface-2)" />
		</svg>
	);
}

function renderStyleArtworkSvg() {
	return (
		<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
			<rect
				x="16"
				y="13"
				width="64"
				height="44"
				rx="5"
				fill="var(--otv-surface-3)"
				stroke="currentColor"
				strokeOpacity="0.28"
				strokeWidth="1.2"
			/>
			<rect
				x="38"
				y="19"
				width="66"
				height="44"
				rx="5"
				fill="var(--otv-accent-soft)"
				stroke="var(--otv-accent)"
				strokeWidth="1.4"
			/>
			<circle cx="57" cy="34" r="5" fill="var(--otv-cyan)" />
			<path d="M44 56 L62 41 L74 49 L85 38 L98 56 Z" fill="var(--otv-accent)" fillOpacity="0.55" />
		</svg>
	);
}

function renderCompositionSvg(presetId?: string) {
	switch (presetId) {
		case "comp-vertical-rule-thirds":
			return (
				<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
					<rect
						x="40"
						y="6"
						width="40"
						height="63"
						rx="3"
						fill="var(--otv-surface-2)"
						stroke="currentColor"
						strokeOpacity="0.45"
						strokeWidth="1.3"
					/>
					<line x1="53.3" y1="6" x2="53.3" y2="69" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="66.7" y1="6" x2="66.7" y2="69" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="40" y1="27" x2="80" y2="27" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="40" y1="48" x2="80" y2="48" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<circle cx="60" cy="24" r="6" fill="var(--otv-accent)" />
					<rect
						x="44"
						y="53"
						width="32"
						height="10"
						rx="2"
						fill="var(--otv-cyan)"
						fillOpacity="0.28"
						stroke="var(--otv-cyan)"
						strokeWidth="1"
					/>
				</svg>
			);
		case "comp-ots-confrontation":
			return (
				<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
					<rect
						x="14"
						y="9"
						width="92"
						height="57"
						rx="4"
						fill="var(--otv-surface-2)"
						stroke="currentColor"
						strokeOpacity="0.35"
						strokeWidth="1.2"
					/>
					<path d="M18 66 C20 44, 34 36, 48 44 L52 66 Z" fill="currentColor" fillOpacity="0.28" />
					<circle cx="77" cy="31" r="8" fill="var(--otv-accent)" fillOpacity="0.85" />
					<path d="M64 58 C65 46, 71 42, 77 42 C83 42, 89 46, 90 58 Z" fill="var(--otv-accent)" fillOpacity="0.45" />
					<line x1="42" y1="40" x2="69" y2="32" stroke="var(--otv-cyan)" strokeWidth="1.3" strokeDasharray="3 2" />
				</svg>
			);
		case "comp-dutch-suspense":
			return (
				<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
					<rect
						x="14"
						y="9"
						width="92"
						height="57"
						rx="4"
						fill="var(--otv-surface-2)"
						stroke="currentColor"
						strokeOpacity="0.35"
						strokeWidth="1.2"
					/>
					<g transform="rotate(-12 60 37.5)">
						<line x1="18" y1="42" x2="102" y2="42" stroke="var(--otv-cyan)" strokeWidth="1.6" />
						<rect x="26" y="20" width="18" height="22" rx="2" fill="currentColor" fillOpacity="0.22" />
						<circle cx="76" cy="30" r="6.5" fill="var(--otv-accent)" />
					</g>
				</svg>
			);
		case "comp-low-angle-hero":
			return (
				<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
					<rect
						x="14"
						y="9"
						width="92"
						height="57"
						rx="4"
						fill="var(--otv-surface-2)"
						stroke="currentColor"
						strokeOpacity="0.35"
						strokeWidth="1.2"
					/>
					<line x1="20" y1="64" x2="55" y2="16" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" />
					<line x1="100" y1="64" x2="65" y2="16" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" />
					<circle cx="60" cy="25" r="7" fill="var(--otv-accent)" />
					<path d="M44 62 L52 34 L68 34 L76 62 Z" fill="var(--otv-cyan)" fillOpacity="0.45" />
				</svg>
			);
		default:
			return (
				<svg viewBox="0 0 120 75" width="100%" height="100%" aria-hidden="true">
					<rect
						x="16"
						y="10"
						width="88"
						height="55"
						rx="4"
						fill="var(--otv-surface-2)"
						stroke="currentColor"
						strokeOpacity="0.4"
						strokeWidth="1.2"
					/>
					<line x1="45" y1="10" x2="45" y2="65" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="75" y1="10" x2="75" y2="65" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="16" y1="28" x2="104" y2="28" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<line x1="16" y1="47" x2="104" y2="47" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" strokeWidth="1" />
					<circle cx="45" cy="28" r="5" fill="var(--otv-accent)" />
				</svg>
			);
	}
}

function renderRhythmSvg(presetId?: string) {
	if (presetId === "rhythm-slow-tension") {
		return (
			<svg viewBox="0 0 120 60" width="100%" height="100%" aria-hidden="true">
				<line x1="12" y1="48" x2="108" y2="48" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
				<path
					d="M12 42 C28 42, 34 20, 54 20 C72 20, 78 36, 108 16"
					fill="none"
					stroke="var(--otv-cyan)"
					strokeWidth="2.4"
					strokeLinecap="round"
				/>
				<circle cx="54" cy="20" r="3.5" fill="var(--otv-accent)" />
				<circle cx="108" cy="16" r="3.5" fill="var(--otv-cyan)" />
			</svg>
		);
	}
	if (presetId === "rhythm-action-impact") {
		const heights = [10, 14, 12, 38, 28, 16, 40, 22, 14];
		return (
			<svg viewBox="0 0 120 60" width="100%" height="100%" aria-hidden="true">
				<line x1="10" y1="49" x2="110" y2="49" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
				{heights.map((h, i) => (
					<rect
						key={i}
						x={14 + i * 10.5}
						y={47 - h}
						width="6"
						height={h}
						rx="2"
						fill={h >= 36 ? "var(--otv-accent)" : "var(--otv-gold)"}
						fillOpacity={h >= 36 ? 0.95 : 0.6}
					/>
				))}
			</svg>
		);
	}
	const bars = [24, 36, 18, 42, 16, 30, 22, 34, 15];
	return (
		<svg viewBox="0 0 120 60" width="100%" height="100%" aria-hidden="true">
			<line x1="10" y1="49" x2="110" y2="49" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
			{bars.map((h, i) => (
				<rect
					key={i}
					x={14 + i * 10.5}
					y={47 - h}
					width="6"
					height={h}
					rx="2"
					fill={i < 4 ? "var(--otv-accent)" : "var(--otv-cyan)"}
					fillOpacity={i < 4 ? 0.9 : 0.55}
				/>
			))}
		</svg>
	);
}

function renderCameraSvg(presetId?: string) {
	switch (presetId) {
		case "cam-dolly-in-closeup":
			return (
				<svg viewBox="0 0 120 68" width="100%" height="100%" aria-hidden="true">
					<circle cx="88" cy="34" r="10" fill="var(--otv-accent-soft)" stroke="var(--otv-accent)" strokeWidth="1.5" />
					<circle cx="88" cy="34" r="4" fill="var(--otv-accent)" />
					<rect x="18" y="26" width="18" height="16" rx="3" fill="currentColor" fillOpacity="0.75" />
					<path
						d="M36 34 L72 34 M66 28 L73 34 L66 40"
						fill="none"
						stroke="var(--otv-cyan)"
						strokeWidth="2"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
					<path d="M36 28 L76 18 M36 40 L76 50" stroke="currentColor" strokeOpacity="0.28" strokeDasharray="2 2" strokeWidth="1.2" />
				</svg>
			);
		case "cam-orbit-hero":
			return (
				<svg viewBox="0 0 120 68" width="100%" height="100%" aria-hidden="true">
					<circle cx="60" cy="30" r="7" fill="var(--otv-accent)" />
					<path
						d="M24 28 A 36 24 0 0 0 96 28"
						fill="none"
						stroke="var(--otv-cyan)"
						strokeWidth="2"
						strokeDasharray="4 3"
					/>
					<rect x="20" y="21" width="14" height="11" rx="2" fill="currentColor" fillOpacity="0.78" />
					<path
						d="M89 24 L97 29 L91 36"
						fill="none"
						stroke="var(--otv-cyan)"
						strokeWidth="2"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "cam-handheld-chase":
			return (
				<svg viewBox="0 0 120 68" width="100%" height="100%" aria-hidden="true">
					<path
						d="M16 42 Q 28 24, 40 38 T 64 32 T 88 34"
						fill="none"
						stroke="var(--otv-accent)"
						strokeWidth="2"
						strokeLinecap="round"
					/>
					<rect x="14" y="34" width="14" height="11" rx="2" fill="currentColor" fillOpacity="0.78" />
					<circle cx="96" cy="32" r="7" fill="var(--otv-cyan)" />
				</svg>
			);
		case "cam-crane-reveal":
			return (
				<svg viewBox="0 0 120 68" width="100%" height="100%" aria-hidden="true">
					<line x1="14" y1="54" x2="106" y2="54" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.2" />
					<circle cx="88" cy="46" r="6" fill="var(--otv-accent)" />
					<path
						d="M22 48 C28 32, 40 20, 62 16"
						fill="none"
						stroke="var(--otv-cyan)"
						strokeWidth="2"
						strokeLinecap="round"
					/>
					<rect x="56" y="10" width="15" height="11" rx="2" fill="currentColor" fillOpacity="0.82" />
					<path d="M71 19 L92 42" stroke="var(--otv-cyan)" strokeOpacity="0.45" strokeDasharray="3 2" strokeWidth="1.2" />
				</svg>
			);
		default:
			return (
				<svg viewBox="0 0 120 68" width="100%" height="100%" aria-hidden="true">
					<rect x="22" y="25" width="22" height="18" rx="3" fill="currentColor" fillOpacity="0.75" />
					<path
						d="M44 30 L88 18 L88 50 L44 38 Z"
						fill="var(--otv-cyan)"
						fillOpacity="0.22"
						stroke="var(--otv-cyan)"
						strokeWidth="1.4"
					/>
				</svg>
			);
	}
}

const VISUAL_SIZES = { xs: 24, sm: 32, dock: 18, md: 44, lg: 64 } as const;

export function MaterialVisualPreview({ preset, category, size }: MaterialVisualPreviewProps) {
	const swatches = preset?.swatches?.filter(Boolean) ?? [];
	const coverUrl = preset?.coverUrl;
	let content: ReactNode;
	if (category === "character") {
		content = coverUrl ? (
			<>
				<img src={coverUrl} alt="" loading="lazy" draggable={false} />
				<div className="otv-material-visual-scrim" />
			</>
		) : (
			renderCharacterSilhouetteSvg()
		);
	} else if (category === "style") {
		content = coverUrl ? (
			<>
				<img src={coverUrl} alt="" loading="lazy" draggable={false} />
				<div className="otv-material-visual-scrim" />
			</>
		) : (
			renderStyleArtworkSvg()
		);
	} else if (category === "palette") {
		content = swatches.length > 0 ? renderPaletteSvg(swatches) : renderPaletteWheelSvg();
	} else if (category === "composition") {
		content = renderCompositionSvg(preset?.id);
	} else if (category === "rhythm") {
		content = renderRhythmSvg(preset?.id);
	} else {
		content = renderCameraSvg(preset?.id);
	}

	if (size) {
		const box = VISUAL_SIZES[size];
		return (
			<span
				className={`otv-material-visual otv-material-visual-${size}`}
				style={{ width: box, height: box }}
				aria-hidden="true"
			>
				{content}
			</span>
		);
	}
	return (
		<div className="otv-material-visual-card" aria-hidden="true">
			{content}
		</div>
	);
}
