import * as path from "node:path";
import { Ctx, PhpNode, phpFile, resolveName, statements, stringValue } from "./php";
import { Project, Target } from "./project";

export interface MethodInfo {
	name: string;
	isStatic: boolean;
	/** every parameter has a default or is variadic */
	optionalParams: boolean;
	returnType?: string;
	node: PhpNode;
	owner: ClassInfo;
	target: Target;
}

export interface ClassInfo {
	kind: "class" | "trait" | "interface";
	fqn: string;
	name: string;
	file: string;
	ctx: Ctx;
	extends?: string;
	implements: string[];
	traits: string[];
	methods: MethodInfo[];
	/** the `$table` property's default, when a string */
	table?: string;
	target: Target;
	node: PhpNode;
}

const KINDS = new Set(["class", "trait", "interface"]);

/** Every class, trait and interface declared under `app/`, by lower-cased FQN. */
export function classIndex(project: Project): Map<string, ClassInfo> {
	return project.cached("classes", () => {
		const out = new Map<string, ClassInfo>();
		for (const file of project.files.list(project.abs("app"), n => n.endsWith(".php"))) {
			for (const cls of classesIn(project, file)) out.set(cls.fqn.toLowerCase(), cls);
		}
		return out;
	});
}

export function findClass(project: Project, fqn: string): ClassInfo | undefined {
	return classIndex(project).get(fqn.replace(/^\\/, "").toLowerCase());
}

/** The classes declared in the PHP files directly inside `dir`. */
export function classesInDir(project: Project, dir: string): ClassInfo[] {
	return [...classIndex(project).values()].filter(c => path.dirname(c.file) === dir);
}

function classesIn(project: Project, file: string): ClassInfo[] {
	const php = phpFile(project, file);
	if (!php) return [];
	const out: ClassInfo[] = [];
	for (const s of statements(php.ast)) {
		if (!KINDS.has(s.kind) || !s.name?.name) continue;
		const name: string = s.name.name;
		const cls: ClassInfo = {
			kind: s.kind as ClassInfo["kind"],
			fqn: php.ctx.ns ? `${php.ctx.ns}\\${name}` : name,
			name,
			file,
			ctx: php.ctx,
			extends: s.extends?.name ? resolveName(nameOf(s.extends), php.ctx) : undefined,
			implements: (s.kind === "interface" ? s.extends ?? [] : s.implements ?? []).map((n: PhpNode) => resolveName(nameOf(n), php.ctx)),
			traits: [],
			methods: [],
			target: { file, start: s.name.loc.start.offset, end: s.name.loc.end.offset },
			node: s,
		};
		if (s.kind === "interface") cls.extends = undefined;
		for (const member of s.body ?? []) {
			if (member.kind === "traituse") {
				cls.traits.push(...(member.traits ?? []).map((n: PhpNode) => resolveName(nameOf(n), php.ctx)));
			}
			else if (member.kind === "method" && member.name?.name) {
				cls.methods.push({
					name: member.name.name,
					isStatic: !!member.isStatic,
					optionalParams: (member.arguments ?? []).every((p: PhpNode) => p.value != null || p.variadic),
					returnType: member.type?.name,
					node: member,
					owner: cls,
					target: { file, start: member.name.loc.start.offset, end: member.name.loc.end.offset },
				});
			}
			else if (member.kind === "propertystatement") {
				for (const p of member.properties ?? []) {
					if (p.name?.name === "table" && stringValue(p.value) !== undefined) cls.table = stringValue(p.value);
				}
			}
		}
		out.push(cls);
	}
	return out;
}

/** A `name` node as written, with the leading `\` of a fully qualified one. */
export function nameOf(n: PhpNode): string {
	return n.resolution === "fqn" && !n.name.startsWith("\\") ? `\\${n.name}` : n.name;
}
