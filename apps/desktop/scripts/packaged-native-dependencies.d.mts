export interface PackagedNativeDependencies {
	required: string[];
	optional: string[];
	asarUnpack: string[];
}

export interface PackagedNativeDependencyOptions {
	speechInputEnabled?: boolean;
}

export function resolvePackagedNativeDependencies(
	platformFamilies: Set<string>,
	options?: PackagedNativeDependencyOptions,
): PackagedNativeDependencies;

export function resolveMainBundleExternals(options?: PackagedNativeDependencyOptions): string[];

export function resolveKoffiNativeTriplets(platformTags: string[]): string[];

export function isForeignPrebuild(name: string, relativePath: string, platformFamilies: Set<string>): boolean;

export function pruneKoffiNativeBuilds(packageDir: string, platformTags: string[]): void;
