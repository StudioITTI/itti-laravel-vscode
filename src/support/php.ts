import { Engine } from "php-parser";
import { Project, Target } from "./project";

/** php-parser's AST, loosely typed: every node has a `kind` and (with positions on) a `loc`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PhpNode = { kind: string; loc?: { start: { offset: number }; end: { offset: number } }; [key: string]: any };

const engine = new Engine({
	parser: { extractDoc: false, suppressErrors: true, version: "8.5" },
	ast: { withPositions: true },
});

/** Parsed once per distinct text; survives `Project.invalidate()`. */
const parsed = new Map<string, { text: string; ast: PhpNode | undefined }>();

export function parsePhp(text: string): PhpNode | undefined {
	try {
		return engine.parseCode(text, "file.php") as unknown as PhpNode;
	}
	catch {
		return undefined;
	}
}

/** Name resolution context of a file: its namespace and `use` imports (lower-cased alias → FQN). */
export interface Ctx {
	ns: string;
	uses: Map<string, string>;
}

export interface PhpFile {
	file: string;
	ast: PhpNode;
	/** The namespace and imports in force at the top level (the file's only namespace, as in Laravel code). */
	ctx: Ctx;
}

export function phpFile(project: Project, file: string): PhpFile | undefined {
	return project.cached(`php:${file}`, () => {
		const text = project.files.read(file);
		if (text === undefined) return undefined;
		let cached = parsed.get(file);
		if (cached?.text !== text) {
			cached = { text, ast: parsePhp(text) };
			parsed.set(file, cached);
		}
		return cached.ast ? { file, ast: cached.ast, ctx: ctxOf(cached.ast) } : undefined;
	});
}

/** Top-level statements, looking inside a `namespace X;` block. */
export function statements(ast: PhpNode): PhpNode[] {
	const out: PhpNode[] = [];
	for (const child of ast.children ?? []) {
		if (child.kind === "namespace") out.push(...child.children);
		else out.push(child);
	}
	return out;
}

export function ctxOf(ast: PhpNode): Ctx {
	const ns = (ast.children ?? []).find((c: PhpNode) => c.kind === "namespace");
	const uses = new Map<string, string>();
	for (const s of statements(ast)) {
		if (s.kind !== "usegroup" || (s.type && s.type !== "class")) continue;
		for (const item of s.items ?? []) {
			const full = trimSlash(s.name ? `${s.name}\\${item.name}` : item.name);
			const alias = item.alias?.name ?? full.split("\\").pop()!;
			uses.set(alias.toLowerCase(), full);
		}
	}
	return { ns: ns ? trimSlash(ns.name) : "", uses };
}

const trimSlash = (s: string) => s.replace(/^\\/, "");

/** A class name as written (`Foo`, `Bar\Foo`, `\App\Foo`) to its FQN without the leading backslash. */
export function resolveName(name: string, ctx: Ctx): string {
	if (name.startsWith("\\")) return trimSlash(name);
	const lower = name.toLowerCase();
	if (["self", "static", "parent"].includes(lower)) return name;
	const [first, ...rest] = name.split("\\");
	const imported = ctx.uses.get(first.toLowerCase());
	if (imported) return [imported, ...rest].join("\\");
	if (lower.startsWith("namespace\\")) return [ctx.ns, ...rest].filter(Boolean).join("\\");
	return ctx.ns ? `${ctx.ns}\\${name}` : name;
}

/** Visit every node below `node`; returning false skips a node's children. */
export function walk(node: PhpNode, visit: (n: PhpNode, parents: PhpNode[]) => boolean | void, parents: PhpNode[] = []): void {
	if (visit(node, parents) === false) return;
	parents.push(node);
	for (const [key, value] of Object.entries(node)) {
		if (key === "loc") continue;
		if (Array.isArray(value)) {
			for (const c of value) if (isNode(c)) walk(c, visit, parents);
		}
		else if (isNode(value)) {
			walk(value, visit, parents);
		}
	}
	parents.pop();
}

const isNode = (v: unknown): v is PhpNode => !!v && typeof v === "object" && typeof (v as PhpNode).kind === "string";

export function stringValue(n: PhpNode | undefined | null): string | undefined {
	return n?.kind === "string" ? n.value : undefined;
}

/** The text between a plain string literal's quotes. */
export function contentRange(n: PhpNode): [number, number] {
	return [n.loc!.start.offset + 1, n.loc!.end.offset - 1];
}

export function nodeTarget(file: string, n: PhpNode): Target {
	return { file, start: n.loc!.start.offset, end: n.loc!.end.offset };
}

/** The array a file `return`s (lang and config files). */
export function returnedArray(ast: PhpNode): PhpNode | undefined {
	const ret = statements(ast).find(s => s.kind === "return" && s.expr?.kind === "array");
	return ret?.expr;
}

export interface Entry {
	key: string;
	keyNode: PhpNode;
	value: PhpNode;
}

/** The string-keyed entries of an array literal. */
export function entries(array: PhpNode): Entry[] {
	const out: Entry[] = [];
	for (const item of array.items ?? []) {
		if (item?.kind !== "entry" || !item.key) continue;
		const key = stringValue(item.key);
		if (key !== undefined) out.push({ key, keyNode: item.key, value: item.value });
	}
	return out;
}

export function entry(array: PhpNode, key: string): Entry | undefined {
	return entries(array).find(e => e.key === key);
}

/** Each node's parent, for walking outwards. */
export function parentMap(ast: PhpNode): Map<PhpNode, PhpNode> {
	const out = new Map<PhpNode, PhpNode>();
	walk(ast, (n, parents) => {
		if (parents.length) out.set(n, parents[parents.length - 1]);
	});
	return out;
}

export function ancestors(node: PhpNode, parents: Map<PhpNode, PhpNode>): PhpNode[] {
	const out: PhpNode[] = [];
	for (let p = parents.get(node); p; p = parents.get(p)) out.push(p);
	return out;
}

const LOOKUPS = new Set(["propertylookup", "nullsafepropertylookup", "staticlookup"]);

/** The method or function a call calls: `$x->name()`, `X::name()`, `name()`. */
export function callName(call: PhpNode): string | undefined {
	if (call.kind !== "call") return undefined;
	if (LOOKUPS.has(call.what?.kind)) return call.what.offset?.name;
	if (call.what?.kind === "name") return call.what.name.replace(/^\\/, "");
	return undefined;
}

/** The expression a method is called on (`$x` in `$x->m()`), or the class name node of a static call. */
export function receiver(call: PhpNode): PhpNode | undefined {
	return LOOKUPS.has(call.what?.kind) ? call.what.what : undefined;
}

/** The key of the array entry a value sits in, and for a list item, the key of the array holding the list. */
export function keysAround(node: PhpNode, parents: Map<PhpNode, PhpNode>): { key?: string; listKey?: string } {
	const e = parents.get(node);
	if (e?.kind !== "entry" || e.value !== node) return {};
	if (e.key) return { key: stringValue(e.key) };
	const array = parents.get(e);
	const holder = array && parents.get(array);
	return { listKey: holder?.kind === "entry" && holder.value === array ? stringValue(holder.key) : undefined };
}

/** `config('a.b.c')` (SPEC §4.1): the expression stored under that key, and the file it is in. */
export function configValue(project: Project, key: string): { node: PhpNode; file: PhpFile } | undefined {
	const [name, ...path] = key.split(".");
	const file = phpFile(project, project.abs(`config/${name}.php`));
	if (!file) return undefined;
	let node = returnedArray(file.ast);
	for (const part of path) {
		if (node?.kind !== "array") return undefined;
		node = entry(node, part)?.value;
	}
	return node ? { node, file } : undefined;
}
