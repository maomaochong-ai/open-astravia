interface LocalProviderLike {
	readonly displayName?: string;
}

interface RemoteProviderLike {
	readonly displayName?: string;
	readonly name?: string;
}

/** 企业后台下发的服务商以行 id（UUID）为键，显示名在 `name`；只看 displayName 会把 UUID 当标题。 */
export function resolveProviderLabel(
	provider: string,
	local: LocalProviderLike | undefined,
	remote: RemoteProviderLike | undefined,
): string {
	if (local?.displayName) return local.displayName;
	if (remote?.displayName) return remote.displayName;
	if (typeof remote?.name === "string" && remote.name.trim() !== "") return remote.name;
	if (provider === "astravia-go") return "Astravia Go";
	return provider;
}
