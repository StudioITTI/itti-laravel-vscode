import * as path from "node:path";
import { isMap, isScalar } from "yaml";
import { ClassInfo } from "../support/classes";
import { PathMode, walkPath } from "../support/fieldPath";
import { inJson, langTarget, langVariants, locales, resolveLang, Variant } from "../support/lang";
import { modelForSchemaFile, related, relation } from "../support/models";
import { contentRange, parsePhp, PhpNode, walk } from "../support/php";
import { Project, Target } from "../support/project";
import { getPair, parseYaml, yamlValues } from "../support/yaml";

/** One reference: a range of the file (offsets) and what it points at. */
export interface Ref {
	start: number;
	end: number;
	targets(): Target[];
	variants(): Variant[];
}

export interface Problem {
	start: number;
	end: number;
	message: string;
	severity: "warning" | "weak";
}

/** A string that carries references (SPEC §2, "Host string"). */
export interface Host {
	refs: Ref[];
	problems(): Problem[];
}

const LANG_KEY = /^[a-z]+Key$/;
const SCHEMA_FILES = new Set(["ModelSchema.yaml", "ListSchema.yaml", "EditSchema.yaml"]);
const TRANSLATE_CALL = /(?<![\w$])(\$?t|\$?tc|\$?te|trans|trans_choice|__)\s*\(\s*(['"])([^'"\n]*)\2/g;
const FILTER_PATH = /^list\.filters\.[^.]+\.\[\](\.field)?$/;
const REL_SETTING = /^fields\.[^.]+\.rel\.(title_field|value_field|(attributes|search-attributes|sort-attributes)\.\[\])$/;

/** Every host string in a file's text (SPEC §5, phase 1 subset). */
export function hostsIn(project: Project, file: string, text: string): Host[] {
	const ext = path.extname(file).toLowerCase();
	if (ext === ".yaml" || ext === ".yml") return yamlHosts(project, file, text);
	if (ext === ".php") return phpHosts(project, text);
	if ([".js", ".ts", ".mjs", ".vue"].includes(ext)) return jsHosts(project, text);
	return [];
}

// ---------------------------------------------------------------- YAML (§5.1)

function yamlHosts(project: Project, file: string, text: string): Host[] {
	const doc = parseYaml(text);
	const schema = SCHEMA_FILES.has(path.basename(file));
	let model: ClassInfo | undefined | null = null;
	const modelOf = () => model === null ? (model = modelForSchemaFile(project, file)) : model;
	const out: Host[] = [];

	for (const v of yamlValues(doc, text)) {
		const key = v.path[v.path.length - 1];
		if (v.map && LANG_KEY.test(key)) {
			out.push(langHost(project, v.start, v.text));
			continue;
		}
		if (!schema || !modelOf()) continue;
		const joined = v.path.join(".");
		const m = modelOf()!;

		if (["list.columns.[]", "list.columns.[].field", "list.search.[]", "list.totals.[].field"].includes(joined)
			|| FILTER_PATH.test(joined) || isLayoutField(v.path)
			|| joined === "order.field" || joined === "order.scope.[]") {
			out.push(fieldHost(project, m, v.start, v.text, "field"));
		}
		else if (v.path.length === 4 && v.path[0] === "fields" && v.path[2] === "rel" && v.path[3] === "name") {
			out.push(fieldHost(project, m, v.start, v.text, "relation"));
		}
		else if (REL_SETTING.test(joined)) {
			const relPair = getPair(doc.getIn(["fields", v.path[1]]), "rel");
			const relName = isMap(relPair?.value) ? getPair(relPair.value, "name")?.value : undefined;
			const rel = isScalar(relName) ? relation(project, m, String(relName.value)) : undefined;
			out.push(fieldHost(project, rel ? related(project, rel, m) : undefined, v.start, v.text, "field"));
		}
	}
	return out;
}

function isInLayout(p: string[]): boolean {
	return p.length >= 3 && (p[0] === "edit" || p[0] === "create") && p[1] === "formLayout" && !p.includes("props");
}

/** A bare formLayout item, or a `field:` / `repeater:` value — not inside a repeater's `item`. */
function isLayoutField(p: string[]): boolean {
	if (!isInLayout(p) || p.includes("item")) return false;
	const last = p[p.length - 1];
	return last === "[]" || last === "field" || last === "repeater";
}

// ---------------------------------------------------------------- PHP (§5.2, P7)

function phpHosts(project: Project, text: string): Host[] {
	const ast = parsePhp(text);
	if (!ast) return [];
	const out: Host[] = [];
	walk(ast, (n: PhpNode) => {
		if (n.kind === "entry" && n.key?.kind === "string" && LANG_KEY.test(n.key.value) && n.value?.kind === "string") {
			const [start, end] = contentRange(n.value);
			out.push(langHost(project, start, text.slice(start, end)));
		}
	});
	return out;
}

// ---------------------------------------------------------------- JS / Vue (§5.3, J2)

function jsHosts(project: Project, text: string): Host[] {
	const out: Host[] = [];
	for (const m of text.matchAll(TRANSLATE_CALL)) {
		const start = m.index! + m[0].length - m[3].length - 1;
		out.push(langHost(project, start, m[3]));
	}
	return out;
}

// ---------------------------------------------------------------- reference kinds

/** §6.1: one reference per segment; empty segments too, for completion. */
export function langHost(project: Project, start: number, key: string): Host {
	const trimmed = key.trimEnd();
	if (!trimmed || /::|[\s/${]/.test(trimmed)) return { refs: [], problems: () => [] };
	const segments = trimmed.split(".");
	const refs: Ref[] = [];
	let offset = start;
	segments.forEach((segment, i) => {
		const prefix = segments.slice(0, i + 1);
		refs.push({
			start: offset,
			end: offset + segment.length,
			targets: () => segment ? resolveLang(project, prefix).map(langTarget) : [],
			variants: () => langVariants(project, segments.slice(0, i)),
		});
		offset += segment.length + 1;
	});
	return {
		refs,
		problems: () => {
			if (segments.length < 2 || segments.some(s => !s)) return [];
			const range = { start, end: start + trimmed.length };
			const found = new Set(resolveLang(project, segments).map(n => n.locale));
			if (found.size === 0) {
				return inJson(project, trimmed) ? [] : [{ ...range, severity: "warning", message: `Unknown translation key '${trimmed}'` }];
			}
			const missing = locales(project).filter(l => !found.has(l));
			return missing.length
				? [{ ...range, severity: "weak", message: `Translation '${trimmed}' missing in: ${missing.join(", ")}` }]
				: [];
		},
	};
}

/** §6.2: a field path, `rel:` switching it to relation mode. */
export function fieldHost(project: Project, model: ClassInfo | undefined, start: number, text: string, mode: PathMode): Host {
	const trimmed = text.trimEnd();
	if (!trimmed || /\s/.test(trimmed)) return { refs: [], problems: () => [] };
	let body = trimmed;
	let offset = start;
	let effective = mode;
	if (mode === "field" && trimmed.startsWith("rel:")) {
		effective = "rel";
		offset += 4;
		body = trimmed.slice(4);
	}
	const segments = body.split(".");
	let steps: ReturnType<typeof walkPath> | undefined;
	const step = (i: number) => (steps ??= walkPath(project, model, segments, effective))[i];
	const refs: Ref[] = [];
	segments.forEach((segment, i) => {
		refs.push({ start: offset, end: offset + segment.length, targets: () => step(i)?.targets ?? [], variants: () => step(i)?.variants() ?? [] });
		offset += segment.length + 1;
	});
	return {
		refs,
		problems: () => refs.flatMap((r, i) => {
			const problem = r.start < r.end ? step(i)?.problem : undefined;
			return problem ? [{ start: r.start, end: r.end, severity: "warning", message: problem } as Problem] : [];
		}),
	};
}
