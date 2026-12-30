import path from "node:path";
import ts from "typescript";
import type { Plugin } from "vite";

const HOST_API_IDENTIFIER = "__astraviaHostApi";
const HOST_WINDOW_IDENTIFIER = "__astraviaHostWindow";
const HOST_API_IMPORT = `import { hostApi as ${HOST_API_IDENTIFIER}, hostWindow as ${HOST_WINDOW_IDENTIFIER} } from "@shared/host-api";\n`;
const GLOBAL_WINDOW_IDENTIFIERS = new Set(["window", "globalThis", "self"]);

export interface HostApiAccessTransformOptions {
	readonly repoRoot: string;
	readonly hostApiModule: string;
}

interface TextReplacement {
	readonly start: number;
	readonly end: number;
	readonly text: string;
}

function normalizePath(value: string): string {
	return value.replaceAll("\\", "/");
}

function unwrapExpression(node: ts.Expression): ts.Expression {
	let current = node;
	for (;;) {
		if (
			ts.isParenthesizedExpression(current) ||
			ts.isAsExpression(current) ||
			ts.isTypeAssertionExpression(current) ||
			ts.isNonNullExpression(current) ||
			ts.isSatisfiesExpression(current)
		) {
			current = current.expression;
			continue;
		}
		return current;
	}
}

function isGlobalIdentifier(node: ts.Expression): boolean {
	const expression = unwrapExpression(node);
	return ts.isIdentifier(expression) && GLOBAL_WINDOW_IDENTIFIERS.has(expression.text);
}

function propertyNameText(name: ts.PropertyName | undefined): string | undefined {
	if (!name) return undefined;
	if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
	if (ts.isComputedPropertyName(name)) {
		const expression = unwrapExpression(name.expression);
		if (ts.isStringLiteralLike(expression)) return expression.text;
	}
	return undefined;
}

function bindingPatternReadsAstravia(pattern: ts.ObjectBindingPattern): boolean {
	return pattern.elements.some((element) => {
		const key = propertyNameText(element.propertyName);
		if (key === "astravia") return true;
		return key === undefined && ts.isIdentifier(element.name) && element.name.text === "astravia";
	});
}

function objectLiteralDestructuresAstravia(literal: ts.ObjectLiteralExpression): boolean {
	return literal.properties.some((property) => {
		if (ts.isShorthandPropertyAssignment(property)) return property.name.text === "astravia";
		if (ts.isPropertyAssignment(property)) return propertyNameText(property.name) === "astravia";
		return false;
	});
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
	return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isWriteTarget(node: ts.Expression, parent: ts.Node | undefined): boolean {
	if (!parent) return false;
	if (ts.isBinaryExpression(parent) && parent.left === node && isAssignmentOperator(parent.operatorToken.kind)) {
		return true;
	}
	if (
		(ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
		parent.operand === node &&
		(parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)
	) {
		return true;
	}
	if (ts.isDeleteExpression(parent) && parent.expression === node) return true;
	return false;
}

function scriptKindFor(fileName: string): ts.ScriptKind {
	if (/\.tsx$/i.test(fileName)) return ts.ScriptKind.TSX;
	if (/\.jsx$/i.test(fileName)) return ts.ScriptKind.JSX;
	if (/\.(?:js|mjs|cjs)$/i.test(fileName)) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

/**
 * Rewrites reads of the protected `window.astravia` bridge to the token-bound
 * `hostApi` facade. Only reads reachable through the standard global window,
 * `globalThis` or `self` are rewritten (including type assertions, brackets and
 * object destructuring). Pure helper so tests can exercise every form directly.
 */
export function rewriteHostApiAccess(code: string, fileName = "module.ts"): string | null {
	if (!code.includes("astravia")) return null;
	if (!/\b(?:window|globalThis|self)\b/.test(code)) return null;

	// The parser is relatively expensive; avoid building an AST for every module in dev.
	const sourceFile = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, scriptKindFor(fileName));
	const replacements: TextReplacement[] = [];

	const addReplacement = (node: ts.Node, text: string): void => {
		replacements.push({ start: node.getStart(sourceFile), end: node.getEnd(), text });
	};

	const visit = (node: ts.Node, parent: ts.Node | undefined): void => {
		if (ts.isPropertyAccessExpression(node)) {
			if (
				node.name.text === "astravia" &&
				isGlobalIdentifier(node.expression) &&
				!isWriteTarget(node, parent)
			) {
				addReplacement(node, HOST_API_IDENTIFIER);
			}
		} else if (ts.isElementAccessExpression(node)) {
			const argument = node.argumentExpression ? unwrapExpression(node.argumentExpression) : undefined;
			if (
				argument &&
				ts.isStringLiteralLike(argument) &&
				argument.text === "astravia" &&
				isGlobalIdentifier(node.expression) &&
				!isWriteTarget(node, parent)
			) {
				addReplacement(node, HOST_API_IDENTIFIER);
			}
		} else if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name)) {
			if (bindingPatternReadsAstravia(node.name) && isGlobalIdentifier(node.initializer)) {
				addReplacement(node.initializer, HOST_WINDOW_IDENTIFIER);
			}
		} else if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			ts.isObjectLiteralExpression(node.left) &&
			objectLiteralDestructuresAstravia(node.left) &&
			isGlobalIdentifier(node.right)
		) {
			addReplacement(node.right, HOST_WINDOW_IDENTIFIER);
		}
		ts.forEachChild(node, (child) => visit(child, node));
	};
	visit(sourceFile, undefined);
	if (replacements.length === 0) return null;

	let transformed = code;
	for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
		transformed = `${transformed.slice(0, replacement.start)}${replacement.text}${transformed.slice(replacement.end)}`;
	}
	return `${HOST_API_IMPORT}${transformed}`;
}

/**
 * Applies the Host API access rewrite to renderer and workspace source modules.
 * Runs for both dev and production builds because it is a regular Vite transform.
 */
export function transformHostApiAccess(
	code: string,
	id: string,
	options: HostApiAccessTransformOptions,
): { code: string; map: null } | null {
	const cleanId = normalizePath(id.split("?", 1)[0] ?? "");
	const repoRoot = normalizePath(options.repoRoot);
	const hostApiModule = normalizePath(options.hostApiModule);
	if (!cleanId || cleanId === hostApiModule) return null;
	if (!cleanId.startsWith(`${repoRoot}/`)) return null;

	const relativePath = cleanId.slice(repoRoot.length + 1);
	if (relativePath.includes("node_modules/")) return null;
	if (/\.d\.[cm]?ts$/i.test(relativePath)) return null;
	if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(relativePath)) return null;
	if (!/\.[cm]?[jt]sx?$/i.test(relativePath)) return null;

	const rewritten = rewriteHostApiAccess(code, cleanId);
	if (rewritten === null) return null;
	return { code: rewritten, map: null };
}

export function hostApiAccessTransform(options: HostApiAccessTransformOptions): Plugin {
	return {
		name: "astravia-host-api-access",
		enforce: "pre",
		transform(code, id) {
			return transformHostApiAccess(code, id, options);
		},
	};
}

export function resolveDefaultHostApiTransformOptions(desktopRoot: string): HostApiAccessTransformOptions {
	return {
		repoRoot: path.resolve(desktopRoot, "../.."),
		hostApiModule: path.resolve(desktopRoot, "src/renderer/shared/host-api.ts"),
	};
}
