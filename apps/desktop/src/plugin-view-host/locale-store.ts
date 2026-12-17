/** 当前界面语言。`render` 每次都带上它；SDK 的 useLocale 与 ctx.i18n 都读这一份。 */
export interface LocaleStore {
	get(): string;
	set(locale: string): void;
	subscribe(listener: () => void): () => void;
}

export function createLocaleStore(initial: string): LocaleStore {
	let current = initial;
	const listeners = new Set<() => void>();
	return {
		get: () => current,
		set(locale) {
			if (locale === current) return;
			current = locale;
			for (const listener of [...listeners]) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}
