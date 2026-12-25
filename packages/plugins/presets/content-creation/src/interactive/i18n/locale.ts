export const locales = ['zh-CN', 'en-US', 'ja-JP', 'ko-KR'] as const;
export type Locale = typeof locales[number];
export type LanguagePreference = Locale | 'system';

export function matchLanguage(tag?: string | null): Locale | undefined {
  const base = tag?.trim().toLowerCase().split(/[-_]/)[0];
  return locales.find(locale => locale.split('-')[0] === base);
}

export function systemLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en-US';
  for (const tag of [...(navigator.languages ?? []), navigator.language]) {
    const locale = matchLanguage(tag);
    if (locale) return locale;
  }
  return 'en-US';
}

export const languageNames: Record<Locale, string> = {
  'zh-CN': '简体中文',
  'en-US': 'English',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
};

export const systemLanguageLabel: Record<Locale, string> = {
  'zh-CN': '跟随系统',
  'en-US': 'System',
  'ja-JP': 'システム設定',
  'ko-KR': '시스템 설정',
};
