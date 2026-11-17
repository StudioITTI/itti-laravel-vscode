import * as path from "node:path";
import { isMap, Pair, YAMLMap } from "yaml";
import { ClassInfo, classesInDir, findClass, MethodInfo } from "./classes";
import { columns, hasTable } from "./migrations";
import { configValue, Ctx, PhpNode, resolveName, stringValue, walk } from "./php";
import { Project, Target } from "./project";
import { getPair, keyTarget, keyText, yamlFile } from "./yaml";

const RELATION_CALLS = new Set([
	"hasOne", "hasMany", "belongsTo", "belongsToMany", "morphOne", "morphMany", "morphTo",
	"morphToMany", "morphedByMany", "hasOneThrough", "hasManyThrough",
]);
const UNCOUNTABLE = new Set(["news", "data", "media", "metadata", "equipment", "information", "feedback", "series", "species"]);
const endsWithName = (fqn: string, name: string) => fqn === name || fqn.endsWith(`\\${name}`);

/** The model a schema YAML belongs to (SPEC §4.2). */
export function modelForSchemaFile(project: Project, file: string): ClassInfo | undefined {
	return classesInDir(project, path.dirname(file)).find(c => c.kind === "class" &&
		(c.implements.some(i => endsWithName(i, "IHasModelSchema")) || c.traits.some(t => endsWithName(t, "HasModelSchema"))));
}

/** The class, its traits and parents — app code only (SPEC §4.3). */
export function hierarchy(project: Project, cls: ClassInfo): ClassInfo[] {
	const out: ClassInfo[] = [];
	const visit = (c: ClassInfo | undefined) => {
		if (!c || c.fqn.toLowerCase().startsWith("illuminate\\") || out.includes(c)) return;
		out.push(c);
		c.traits.forEach(t => visit(findClass(project, t)));
		if (c.extends) visit(findClass(project, c.extends));
	};
	visit(cls);
	return out;
}

export function methods(project: Project, cls: ClassInfo): MethodInfo[] {
	const seen = new Set<string>();
	return hierarchy(project, cls).flatMap(c => c.methods).filter(m => {
		const key = m.name.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** `$this-><relation kind>(…)` inside a method. */
function relationCall(m: MethodInfo): PhpNode | undefined {
	let found: PhpNode | undefined;
	walk(m.node, n => {
		if (found) return false;
		if (n.kind === "call" && n.what?.kind === "propertylookup" && n.what.what?.kind === "variable" &&
			n.what.what.name === "this" && RELATION_CALLS.has(n.what.offset?.name)) {
			found = n;
			return false;
		}
		return true;
	});
	return found;
}

export function relations(project: Project, cls: ClassInfo): MethodInfo[] {
	return project.cached(`relations:${cls.fqn}`, () =>
		methods(project, cls).filter(m => !m.isStatic && m.optionalParams && relationCall(m) !== undefined));
}

export function relation(project: Project, cls: ClassInfo, name: string): MethodInfo | undefined {
	return relations(project, cls).find(m => m.name === name);
}

/** The model a relation points at (SPEC §4.3, "Related model"). */
export function related(project: Project, rel: MethodInfo, model: ClassInfo): ClassInfo | undefined {
	const arg = relationCall(rel)?.arguments?.[0];
	const fqn = classOf(project, arg, rel.owner.ctx, model, rel, 0);
	return fqn ? findClass(project, fqn) : undefined;
}

function classOf(project: Project, e: PhpNode | undefined, ctx: Ctx, model: ClassInfo, fn: MethodInfo | undefined, depth: number): string | undefined {
	if (!e || depth > 6) return undefined;
	switch (e.kind) {
		case "staticlookup":
			return e.offset?.name === "class" && e.what?.kind === "name" ? resolveName(nameText(e.what), ctx) : undefined;
		case "string":
			return e.value.trim() ? e.value.replace(/^\\/, "") : undefined;
		case "call": {
			if (e.what?.kind === "propertylookup" && e.what.what?.kind === "variable" && e.what.what.name === "this") {
				const m = methods(project, model).find(x => x.name === e.what.offset?.name);
				if (!m) return undefined;
				for (const ret of returns(m.node)) {
					const found = classOf(project, ret, m.owner.ctx, model, m, depth + 1);
					if (found) return found;
				}
				return undefined;
			}
			if (e.what?.kind === "name" && e.what.name.replace(/^\\/, "") === "config") {
				const key = stringValue(e.arguments?.[0]);
				const value = key !== undefined ? configValue(project, key) : undefined;
				return value ? classOf(project, value.node, value.file.ctx, model, undefined, depth + 1) : undefined;
			}
			return undefined;
		}
		case "variable": {
			if (!fn) return undefined;
			let found: string | undefined;
			walk(fn.node, n => {
				if (found) return false;
				if (n.kind === "assign" && n.left?.kind === "variable" && n.left.name === e.name) {
					found = classOf(project, n.right, ctx, model, fn, depth + 1);
				}
				return true;
			});
			return found;
		}
	}
	return undefined;
}

function nameText(n: PhpNode): string {
	return n.resolution === "fqn" && !n.name.startsWith("\\") ? `\\${n.name}` : n.name;
}

/** The `return` expressions of a function, not of closures inside it. */
function returns(fn: PhpNode): PhpNode[] {
	const out: PhpNode[] = [];
	walk(fn.body ?? fn, n => {
		if (n.kind === "closure" || n.kind === "arrowfunc" || n.kind === "function") return false;
		if (n.kind === "return" && n.expr) out.push(n.expr);
		return true;
	});
	return out;
}

export function snake(name: string): string {
	return name.replace(/(?<=[a-z0-9])([A-Z])/g, "_$1").toLowerCase();
}

function plural(word: string): string {
	if (UNCOUNTABLE.has(word)) return word;
	if (word === "person") return "people";
	if (word === "child") return "children";
	if (word.length > 1 && word.endsWith("y") && !"aeiou".includes(word[word.length - 2])) return `${word.slice(0, -1)}ies`;
	if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
	return `${word}s`;
}

export function table(project: Project, cls: ClassInfo): string {
	if (cls.table) return cls.table;
	const s = snake(cls.name);
	const cut = s.lastIndexOf("_");
	const pluralName = (cut >= 0 ? s.slice(0, cut + 1) : "") + plural(s.slice(cut + 1));
	return [pluralName, s].find(t => hasTable(project, t)) ?? pluralName;
}

export function schemaFile(cls: ClassInfo, name = "ModelSchema.yaml"): string {
	return path.join(path.dirname(cls.file), name);
}

/** `fields:` of the model's ModelSchema.yaml. */
export function schemaFields(project: Project, cls: ClassInfo): YAMLMap | undefined {
	const doc = yamlFile(project, schemaFile(cls));
	const fields = getPair(doc?.contents, "fields")?.value;
	return isMap(fields) ? fields : undefined;
}

export interface FieldSource {
	kind: "schema" | "column" | "accessor";
	target: Target;
	/** the ModelSchema entry, for nested json fields */
	pair?: Pair;
}

const LEGACY_ACCESSOR = /^get(\w+)Attribute$/;

/** Every name a field path may use on a model, with all its sources (SPEC §4.3, "Fields"). */
export function fields(project: Project, cls: ClassInfo): Map<string, FieldSource[]> {
	return project.cached(`fields:${cls.fqn}`, () => {
		const out = new Map<string, FieldSource[]>();
		const add = (name: string, source: FieldSource) => out.set(name, [...out.get(name) ?? [], source]);
		const schema = schemaFile(cls);
		for (const pair of schemaFields(project, cls)?.items ?? []) {
			add(keyText(pair), { kind: "schema", target: keyTarget(schema, pair), pair });
		}
		for (const [name, targets] of columns(project, table(project, cls))) {
			for (const target of targets) add(name, { kind: "column", target });
		}
		for (const m of methods(project, cls)) {
			const legacy = LEGACY_ACCESSOR.exec(m.name)?.[1];
			if (legacy) add(snake(legacy), { kind: "accessor", target: m.target });
			else if (m.returnType && m.returnType.split("\\").pop() === "Attribute") add(snake(m.name), { kind: "accessor", target: m.target });
		}
		return out;
	});
}

/** Nested `fields:` under a ModelSchema field (a json column). */
export function nestedFields(pair: Pair | undefined): YAMLMap | undefined {
	const nested = getPair(pair?.value, "fields")?.value;
	return isMap(nested) ? nested : undefined;
}
