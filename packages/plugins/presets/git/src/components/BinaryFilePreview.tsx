import { useTranslation } from "@astravia-org/plugin-sdk";
import { FilePreview, SegmentedControl } from "@astravia-org/theme-ui/plugin-ui";
import { useEffect, useMemo, useState } from "react";
import type { FileVersions, FileVersionSource } from "../git/fileVersions";
import { readFileVersion } from "../git/fileVersions";

type Side = "after" | "before";

type Loaded = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Uint8Array };

/** Bytes of one version; reads as loading until the bytes of *this* source arrive. */
function useFileVersion(source: FileVersionSource | null): Loaded {
	const [loaded, setLoaded] = useState<{ source: FileVersionSource; value: Loaded } | null>(null);
	useEffect(() => {
		if (!source) return;
		let alive = true;
		readFileVersion(source)
			.then((data) => alive && setLoaded({ source, value: { status: "ready", data } }))
			.catch(
				(error: unknown) =>
					alive &&
					setLoaded({ source, value: { status: "error", message: error instanceof Error ? error.message : String(error) } }),
			);
		return () => {
			alive = false;
		};
	}, [source]);
	return loaded && loaded.source === source ? loaded.value : { status: "loading" };
}

/**
 * A change git cannot diff as text (documents, sheets, images …), shown as the
 * file itself through the host's previewer, the same one the file panel uses.
 * Both versions are offered when the change has both; the new one comes first.
 */
export function BinaryFilePreview({ versions }: { versions: FileVersions }): JSX.Element {
	const { t } = useTranslation();
	const sides = useMemo(() => (["after", "before"] as const).filter((side) => versions[side] !== null), [versions]);
	// 选择要连文件一起记：切换文件时还是同一个组件实例，只存 side 会把上一个文件选的
	// 「改前」带到下一个文件上。记住属于哪一份 versions，换文件自然回到「改后」。
	const [picked, setPicked] = useState<{ versions: FileVersions; side: Side } | null>(null);
	const side =
		picked?.versions === versions && sides.includes(picked.side) ? picked.side : (sides[0] ?? "after");
	const loaded = useFileVersion(versions[side]);

	const items = useMemo(
		() => sides.map((key) => ({ key, label: t(key === "after" ? "binaryPreview.after" : "binaryPreview.before") })),
		[sides, t],
	);

	return (
		<div className="flex h-full min-h-[360px] flex-col">
			{sides.length > 1 ? (
				<div className="flex shrink-0 px-2 pb-1.5">
					<SegmentedControl items={items} value={side} onChange={(next) => setPicked({ versions, side: next })} />
				</div>
			) : side === "before" ? (
				<div className="shrink-0 px-2.5 pb-1 text-[11px] text-muted-foreground/70">{t("binaryPreview.deletedHint")}</div>
			) : null}
			{loaded.status === "loading" ? (
				<div className="px-3 py-2 text-[12px] text-muted-foreground">{t("diff.loading")}</div>
			) : loaded.status === "error" ? (
				<div className="px-3 py-2 text-[12px] text-rose-500">
					{t("binaryPreview.failed")} {loaded.message}
				</div>
			) : (
				<FilePreview key={side} name={versions.name} data={loaded.data} className="min-h-0 flex-1" />
			)}
		</div>
	);
}
