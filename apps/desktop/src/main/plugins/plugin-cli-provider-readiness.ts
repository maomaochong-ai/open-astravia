const readyProviders = new Set<string>();

function key(pluginId: string, providerId: string): string {
	return `${pluginId}:${providerId}`;
}

export function setPluginCliProviderReady(pluginId: string, providerId: string, ready: boolean): void {
	const providerKey = key(pluginId, providerId);
	if (ready) readyProviders.add(providerKey);
	else readyProviders.delete(providerKey);
}

export function clearPluginCliProviderReadiness(pluginId: string): void {
	for (const providerKey of readyProviders) {
		if (providerKey.startsWith(`${pluginId}:`)) readyProviders.delete(providerKey);
	}
}

/** 可选 CLI 缺了不影响插件的 Agent 能力。 */
export function arePluginCliProvidersReady(
	pluginId: string,
	providers: readonly { id: string; optional?: boolean }[],
): boolean {
	return providers.every((provider) => provider.optional || readyProviders.has(key(pluginId, provider.id)));
}
