import * as path from "node:path";
import { ancestors, callName, configValue, entries, entry, nodeTarget, parentMap, PhpFile, PhpNode, phpFile, stringValue, walk } from "./php";
import { Project, Target } from "./project";

const RESOURCE_ACTIONS = ["index", "create", "store", "show", "edit", "update", "destroy"];

export interface Resource {
	target: Target;
	/** the `itti_resource_route(...)` call, for its controller argument */
	call: PhpNode;
	file: PhpFile;
}

/** SPEC §4.6. `patterns`: names built from something that cannot be listed, a variable matching one segment. */
export interface RouteIndex {
	routes: Map<string, Target>;
	resources: Map<string, Resource>;
	patterns: { regex: RegExp; target: Target }[];
}

export function routeIndex(project: Project): RouteIndex {
	return project.cached("routes", () => {
		const index: RouteIndex = { routes: new Map(), resources: new Map(), patterns: [] };
		const dir = project.abs("routes");
		const files = project.files.list(dir, n => n.endsWith(".php")).flatMap(f => phpFile(project, f) ?? []);
		const prefixes = filePrefixes(files, dir);
		for (const file of files) {
			const parents = parentMap(file.ast);
			const filePrefix = prefixes.get(rel(dir, file.file)) ?? "";
			walk(file.ast, n => {
				const name = callName(n);
				const first = n.arguments?.[0];
				if (!first) return;
				if (name === "name" && n.what?.kind !== "name" && !isGroupPrefix(n, parents)) {
					const prefix = filePrefix + enclosingPrefix(n, parents);
					const target = nodeTarget(file.file, first);
					if (first.kind === "string") add(index.routes, prefix + first.value, target);
					else if (first.kind === "encapsed") {
						const names = expand(project, first, parents);
						if (names) names.forEach(x => add(index.routes, prefix + x, target));
						else index.patterns.push({ regex: patternOf(prefix, first), target });
					}
				}
				else if (name === "itti_resource_route" && n.what?.kind === "name" && first.kind === "string") {
					const resource = filePrefix + enclosingPrefix(n, parents) + first.value;
					const target = nodeTarget(file.file, first);
					if (!index.resources.has(resource)) index.resources.set(resource, { target, call: n, file });
					const only = n.arguments?.[2]?.kind === "array"
						? n.arguments[2].items.map((i: PhpNode) => stringValue(i?.value)).filter(Boolean) as string[]
						: RESOURCE_ACTIONS;
					for (const action of [...only, "exportList"]) add(index.routes, `${resource}.${action}`, target);
				}
			});
		}
		return index;
	});
}

export function findRoute(index: RouteIndex, name: string): Target | undefined {
	return index.routes.get(name) ?? index.patterns.find(p => p.regex.test(name))?.target;
}

const add = (map: Map<string, Target>, name: string, target: Target) => {
	if (!map.has(name)) map.set(name, target);
};
const rel = (dir: string, file: string) => path.relative(dir, file).split(path.sep).join("/");

/** The call chained onto `call`: `->group()` in `->name('x.')->group()`. */
function chainedOnto(call: PhpNode, parents: Map<PhpNode, PhpNode>): PhpNode | undefined {
	const lookup = parents.get(call);
	const next = lookup && parents.get(lookup);
	return lookup?.what === call && next?.kind === "call" && next.what === lookup ? next : undefined;
}

/** `->name('x.')` that only prefixes a group. */
function isGroupPrefix(call: PhpNode, parents: Map<PhpNode, PhpNode>): boolean {
	for (let c = chainedOnto(call, parents); c; c = chainedOnto(c, parents)) if (callName(c) === "group") return true;
	return false;
}

/** The name prefix a `group()` call adds: `->name('x.')` / `->as('x.')` before it, or `'as'` in its array. */
function namePrefix(group: PhpNode): string {
	const chain: PhpNode[] = [];
	for (let c = group.what?.what; c?.kind === "call"; c = c.what?.what) chain.unshift(c);
	const chained = chain.filter(c => ["name", "as"].includes(callName(c) ?? "")).map(c => stringValue(c.arguments?.[0]) ?? "").join("");
	const array = group.arguments?.[0];
	return chained + (array?.kind === "array" ? stringValue(entry(array, "as")?.value) ?? "" : "");
}

/** Prefixes of the groups whose arguments hold `node`, outermost first. */
function enclosingPrefix(node: PhpNode, parents: Map<PhpNode, PhpNode>): string {
	const parts: string[] = [];
	let child = node;
	for (const a of ancestors(node, parents)) {
		if (a.kind === "call" && callName(a) === "group" && a.arguments?.includes(child)) parts.unshift(namePrefix(a));
		child = a;
	}
	return parts.join("");
}

/** Route files mounted inside a group (`base_path('routes/x.php')`, a `require` in a closure): their prefix. */
function filePrefixes(files: PhpFile[], dir: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const file of files) {
		const parents = parentMap(file.ast);
		walk(file.ast, n => {
			const value = stringValue(n);
			if (!value?.endsWith(".php")) return;
			const target = value.split("routes/").pop()!.replace(/^\//, "");
			if (files.some(f => rel(dir, f.file) === target) && !out.has(target)) out.set(target, enclosingPrefix(n, parents));
		});
	}
	return out;
}

/** The parts of `"a.$x.{$y}b"`: literal text, and variable names. */
function parts(encapsed: PhpNode): ({ text: string } | { variable: string })[] {
	return (encapsed.value ?? []).map((p: PhpNode) => {
		const e = p.expression;
		if (e?.kind === "string") return { text: e.value };
		if (e?.kind === "variable" && typeof e.name === "string") return { variable: e.name };
		return { variable: "?" };
	});
}

function patternOf(prefix: string, encapsed: PhpNode): RegExp {
	const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`^${escape(prefix)}${parts(encapsed).map(p => "text" in p ? escape(p.text) : "[^.]+").join("")}$`);
}

/** One name per value of each variable's `foreach`; undefined when a variable cannot be listed. */
function expand(project: Project, encapsed: PhpNode, parents: Map<PhpNode, PhpNode>): string[] | undefined {
	let names = [""];
	for (const part of parts(encapsed)) {
		if ("text" in part) {
			names = names.map(n => n + part.text);
			continue;
		}
		const values = loopValues(project, encapsed, part.variable, parents);
		if (!values) return undefined;
		names = names.flatMap(n => values.map(v => n + v));
	}
	return names;
}

function loopValues(project: Project, node: PhpNode, variable: string, parents: Map<PhpNode, PhpNode>): string[] | undefined {
	for (const loop of ancestors(node, parents)) {
		if (loop.kind !== "foreach") continue;
		const source = loop.source;
		if (loop.value?.kind === "variable" && loop.value.name === variable) {
			if (callName(source) === "array_keys" && source.what?.kind === "name") return keysOf(project, source.arguments?.[0]);
			const array = arrayOf(project, source);
			return array?.items.map((i: PhpNode) => stringValue(i?.value)).filter((v: string | undefined): v is string => v !== undefined);
		}
		if (loop.key?.kind === "variable" && loop.key.name === variable) return keysOf(project, source);
	}
	return undefined;
}

function keysOf(project: Project, e: PhpNode | undefined): string[] | undefined {
	const array = arrayOf(project, e);
	return array ? entries(array).map(x => x.key) : undefined;
}

/** A literal array, or the array `config('…')` returns. */
function arrayOf(project: Project, e: PhpNode | undefined): PhpNode | undefined {
	if (e?.kind === "array") return e;
	if (e?.kind === "call" && e.what?.kind === "name" && callName(e) === "config") {
		const key = stringValue(e.arguments?.[0]);
		const value = key !== undefined ? configValue(project, key)?.node : undefined;
		return value?.kind === "array" ? value : undefined;
	}
	return undefined;
}
