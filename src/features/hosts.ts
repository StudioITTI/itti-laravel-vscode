import * as path from "node:path";
import { isMap, isScalar, isSeq, Node, YAMLMap } from "yaml";
import { ClassInfo } from "../support/classes";
import { controllerOfResource, modelOf, pagesOfModel, schemaFilesOf } from "../support/domains";
import { PathMode, walkPath } from "../support/fieldPath";
import { iconIndex, iconTarget, isIconName } from "../support/icons";
import { jsonLocales, jsonTarget, jsonVariants, resolveJson } from "../support/jsonLang";
import { inJson, langTarget, langVariants, locales, resolveLang, Variant } from "../support/lang";
import { fields, modelForSchemaFile, related, relation, schemaFile, schemaFields } from "../support/models";
import {
	ancestors, callName, configValue, contentRange, Ctx, ctxOf, entries, entry, keysAround, nodeTarget, parentMap, parsePhp,
	PhpNode, receiver, resolveName, returnedArray, stringValue, walk,
} from "../support/php";
import { Project, Target } from "../support/project";
import { mailPlaceholders, mailTemplates, permissionMap, permissionSet } from "../support/registries";
import { findRoute, routeIndex } from "../support/routes";
import { viewIndex } from "../support/views";
import { reachable, slotIndex } from "../support/vue";
import { findClass } from "../support/classes";
import { getPair, keyTarget, keyText, nodeRangeTarget, parseYaml, yamlFile, yamlKeys, yamlValues, YamlValue } from "../support/yaml";

/** One reference: a range of the file (offsets) and what it points at. */
export interface Ref {
	start: number;
	end: number;
	targets(): Target[];
	variants(): Variant[];
	/** an `mdi-…` icon name, drawn beside the line */
	icon?: string;
	/** false for a frontend key's earlier segments: they resolve to the whole key but are not usages of it */
	usage?: boolean;
}

export interface Problem {
	start: number;
	end: number;
	message: string;
	severity: "warning" | "weak";
	/** SPEC §10: add the key to these locales — into the JSON files for a frontend key */
	addTranslation?: { segments: string[]; locales: string[]; json?: boolean };
}

/** A string that carries references (SPEC §2, "Host string"). */
export interface Host {
	refs: Ref[];
	problems(): Problem[];
}

const NONE: Host = { refs: [], problems: () => [] };
const LANG_KEY = /^[a-z]+Key$/;
const SCHEMA_FILES = new Set(["ModelSchema.yaml", "ListSchema.yaml", "EditSchema.yaml"]);
const TRANSLATE_CALL = /(?<![\w$])(\$?t|\$?tc|\$?te|trans|trans_choice|__)\s*\(\s*(['"])([^'"\n]*)\2/g;
const QUOTED_ICON = /(['"])(mdi-[a-zA-Z0-9-]*)\1/g;
/** A field path in a list or a `lists.<name>` variant. */
const LIST_FIELD = /^(list|lists\.[^.]+)\.(columns\.\[\](\.field)?|search\.\[\]|totals\.\[\]\.field|filters\.[^.]+\.\[\](\.field)?)$/;
/** Layout conditions: their keys name fields, their values are what those fields are compared with. */
const CONDITIONS = new Set(["when", "whenAny", "whenNot", "whenEmpty"]);
const COMPARING = new Set(["when", "whenAny", "whenNot"]);
const REL_SETTING = /^fields\.[^.]+\.rel\.(title_field|value_field|(attributes|search-attributes|sort-attributes)\.\[\])$/;
const PARTIALS: Record<string, string> = { "cms-blocks.php": "public.blocks.", "cms-popups.php": "public.popups." };
const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const MAIL_CLASSES = new Set(["MailTemplateRenderer", "EmailTemplate"]);
const MAIL_METHODS = new Set(["render", "renderPreview", "isEnabled", "forCode", "definition"]);

/** Every host string in a file's text (SPEC §5). */
export function hostsIn(project: Project, file: string, text: string): Host[] {
	const ext = path.extname(file).toLowerCase();
	if (ext === ".yaml" || ext === ".yml") return yamlHosts(project, file, text);
	if (ext === ".php") return phpHosts(project, file, text);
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
		if (isIconName(v.text)) {
			out.push(iconHost(project, v.start, v.text));
			continue;
		}
		if (key === "html-preset") {
			out.push(presetHost(project, v.start, v.text));
			continue;
		}
		// Y16: a module gate, unless `module` is a field's own name
		if (schema && key === "module" && v.map && v.text !== "~" && v.path[v.path.length - 2] !== "fields") {
			out.push(moduleHost(project, v.start, v.text));
			continue;
		}
		if (!schema || !modelOf()) continue;
		const joined = v.path.join(".");
		const m = modelOf()!;
		const inLayout = isInLayout(v.path);
		const n = v.path.length;
		const condition = conditionHost(project, m, v);
		if (condition) {
			out.push(condition);
			continue;
		}

		if (isLayoutField(v) && key === "repeater") {
			const host = fieldHost(project, m, v.start, v.text, "field");
			out.push({ refs: host.refs, problems: () => [...host.problems(), ...repeaterProblems(project, m, v.start, v.text)] });
		}
		else if (LIST_FIELD.test(joined) || isLayoutField(v) || joined === "order.field" || joined === "order.scope.[]") {
			out.push(fieldHost(project, m, v.start, v.text, "field"));
		}
		else if (inLayout && n >= 2 && key === "[]" && v.path[n - 2] === "columns" && getPair(v.maps[n - 2], "list")) {
			// an embed's `columns`: fields of the child list
			const resource = getPair(v.maps[n - 2], "list")?.value;
			const child = isScalar(resource) ? resourceModel(project, String(resource.value)) : undefined;
			if (child) out.push(fieldHost(project, child, v.start, v.text, "field"));
		}
		else if (n === 4 && v.path[0] === "fields" && v.path[2] === "rel" && v.path[3] === "create") {
			out.push(resourceHost(project, v.start, v.text));
		}
		else if (inLayout && (key === "slot" || key === "emptySlot" || v.path[v.path.length - 2] === "cells")) {
			out.push(slotHost(project, m, v.start, v.text));
		}
		else if (inLayout && key === "list") {
			out.push(resourceHost(project, v.start, v.text));
		}
		else if (inLayout && key === "tabTitle") {
			const repeater = getPair(v.map, "repeater")?.value;
			out.push(tabTitleHost(project, m, isScalar(repeater) ? String(repeater.value) : undefined, v.start, v.text));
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
	if (schema && modelOf()) {
		// Y14: the keys of a condition map name fields
		for (const k of yamlKeys(doc, text)) {
			if (!CONDITIONS.has(k.path[k.path.length - 1]) || !isLayoutPath(k.path)) continue;
			const repeater = repeaterOf(k.path, k.maps);
			if (repeater === undefined) {
				out.push(fieldHost(project, modelOf()!, k.start, k.text, "field"));
				continue;
			}
			const first = k.text.split(".")[0];
			out.push(tabTitleHost(project, modelOf()!, repeater, k.start, first));
		}
	}
	return out;
}

function isLayoutPath(p: string[]): boolean {
	return p.length >= 3 && (p[0] === "edit" || p[0] === "create") && p[1] === "formLayout" && !p.includes("props");
}

/** A layout path outside the condition maps, which have rules of their own. */
function isInLayout(p: string[]): boolean {
	return isLayoutPath(p) && !p.some(k => CONDITIONS.has(k));
}

/** The repeater whose `item` the path is in (the nearest), if any. */
function repeaterOf(p: string[], maps: (YAMLMap | undefined)[]): string | undefined {
	for (let i = p.length - 1; i >= 0; i--) {
		const repeater = p[i] === "item" ? getPair(maps[i], "repeater")?.value : undefined;
		if (repeater) return isScalar(repeater) ? String(repeater.value) : undefined;
	}
	return undefined;
}

/**
 * A scalar inside a layout condition (Y14, Y15): a value compared with a field, a `whenEmpty` flag, or a condition
 * key's own value while its first key is still being typed. Undefined when the value is none of these.
 */
function conditionHost(project: Project, model: ClassInfo, v: YamlValue): Host | undefined {
	const p = v.path;
	const n = p.length;
	if (!isLayoutPath(p)) return undefined;
	const repeater = () => repeaterOf(p, v.maps);
	if (CONDITIONS.has(p[n - 1])) {
		// a key being typed: field names, no warning
		return single(v.start, v.text, () => [], () => {
			const r = repeater();
			if (r === undefined) return [...fields(project, model)].map(([label, sources]) => ({ label, kind: "field", detail: [...new Set(sources.map(s => s.kind))].join(", ") }));
			return [...repeaterItemFields(project, model, r)?.items ?? []].map(pair => ({ label: keyText(pair), kind: "field", detail: "item field" } as Variant));
		});
	}
	if (p[n - 2] === "whenEmpty") {
		return single(v.start, v.text, () => [], () => [{ label: "true", kind: "value" }, { label: "false", kind: "value" }]);
	}
	if (COMPARING.has(p[n - 2])) return optionHost(project, model, repeater(), p[n - 1], v.start, v.text);
	if (n >= 4 && p[n - 1] === "[]" && COMPARING.has(p[n - 3])) return optionHost(project, model, repeater(), p[n - 2], v.start, v.text);
	return p.some(k => CONDITIONS.has(k)) ? NONE : undefined;
}

/** The model of the controller an `itti_resource_route()` name registers. */
function resourceModel(project: Project, name: string): ClassInfo | undefined {
	const resource = routeIndex(project).resources.get(name);
	const controller = resource && controllerOfResource(project, resource);
	return controller && modelOf(project, controller);
}

function repeaterItemFields(project: Project, model: ClassInfo, repeater: string): YAMLMap | undefined {
	const field = getPair(schemaFields(project, model), repeater)?.value;
	const map = getPair(getPair(field, "array-item")?.value, "fields")?.value;
	return isMap(map) ? map : undefined;
}

interface OptionItem { value: string; target: Target; title?: string }

/** §6.16: one of the compared field's `options`; no diagnostics. */
function optionHost(project: Project, model: ClassInfo, repeater: string | undefined, field: string, start: number, value: string): Host {
	const options = (): OptionItem[] => {
		let map: YAMLMap | undefined = repeater === undefined ? schemaFields(project, model) : repeaterItemFields(project, model, repeater);
		let declared: unknown;
		for (const segment of field.split(".")) {
			declared = getPair(map, segment)?.value;
			if (!isMap(declared)) return [];
			const nested = getPair(declared, "fields")?.value;
			map = isMap(nested) ? nested : undefined;
		}
		return yamlOptions(schemaFile(model), declared);
	};
	return single(start, value,
		() => options().filter(o => o.value === value).map(o => o.target),
		() => options().map(o => ({ label: o.value, kind: "value", detail: o.title })));
}

/** `options:` items: a string, a single-key mapping (its key), or a mapping with `value:`. */
function yamlOptions(file: string, field: unknown): OptionItem[] {
	const options = getPair(field, "options")?.value;
	if (!isSeq(options)) return [];
	const scalarText = (x: unknown) => isScalar(x) ? String(x.value) : undefined;
	return options.items.flatMap((item): OptionItem[] => {
		if (isScalar(item)) return [{ value: String(item.value), target: nodeRangeTarget(file, item) }];
		if (!isMap(item)) return [];
		const explicit = getPair(item, "value");
		if (explicit && isScalar(explicit.value)) {
			const title = scalarText(getPair(item, "title")?.value) ?? scalarText(getPair(item, "titleKey")?.value);
			return [{ value: String(explicit.value.value), target: nodeRangeTarget(file, explicit.value as Node), title }];
		}
		return item.items.length === 1 ? [{ value: keyText(item.items[0]), target: keyTarget(file, item.items[0]), title: scalarText(item.items[0].value) }] : [];
	});
}

/**
 * A bare formLayout item, a colspan's `item:`, or a `field:` / `repeater:` value — not inside a repeater's
 * `item` (named relative to the item) nor a list embed (what it names belongs to the child list).
 */
function isLayoutField(v: YamlValue): boolean {
	const p = v.path;
	if (!isInLayout(p) || p.some((k, i) => (k === "item" && getPair(v.maps[i], "repeater")) || (k !== "list" && getPair(v.maps[i], "list")))) return false;
	const last = p[p.length - 1];
	return last === "[]" || last === "field" || last === "repeater" || (last === "item" && !!getPair(v.map, "colspan"));
}

// ---------------------------------------------------------------- PHP (§5.2)

function phpHosts(project: Project, file: string, text: string): Host[] {
	const ast = parsePhp(text);
	if (!ast) return [];
	const parents = parentMap(ast);
	const ctx = ctxOf(ast);
	const out: Host[] = [];
	walk(ast, n => {
		if (n.kind !== "string" || !n.loc) return;
		const host = phpHost(project, file, text, ast, ctx, parents, n);
		if (host) out.push(...Array.isArray(host) ? host : [host]);
	});
	return out;
}

function phpHost(project: Project, file: string, text: string, ast: PhpNode, ctx: Ctx, parents: Map<PhpNode, PhpNode>, n: PhpNode): Host | Host[] | undefined {
	const [start, end] = contentRange(n);
	const value = text.slice(start, end);
	const base = path.basename(file);

	if (isIconName(value)) return iconHost(project, start, value);
	const restricted = restrictedHost(project, ctx, parents, n, start, value);
	if (restricted) return restricted;
	const mail = mailHost(project, ast, parents, n, start, value, base);
	if (mail) return mail;

	const { key, listKey } = keysAround(n, parents);
	if (key !== undefined && LANG_KEY.test(key)) return langHost(project, start, value);
	if (base === "navigation.php" && key === "route") return routeHost(project, start, value);
	if (base === "navigation.php" && (key === "active" || listKey === "active")) return routePatternHost(project, start, value);
	if (key === "view" && value.includes(".")) return viewHost(project, start, value);
	if (key === "partial" && PARTIALS[base]) return viewHost(project, start, value, PARTIALS[base]);
	if (key === "html-preset") return presetHost(project, start, value);
	// a PageType's `view(): string { return 'public.types.content'; }`
	if (parents.get(n)?.kind === "return" && ancestors(n, parents).find(a => a.kind === "method" || a.kind === "function" || a.kind === "closure")?.name?.name === "view") {
		return viewHost(project, start, value);
	}
	return listVariantHost(project, ctx, parents, n, start, value)
		?? registryConditionHost(file, parents, n, start, value)
		?? registryFieldHost(file, parents, n, start, value, key);
}

/** P17: `protected ?string $listVariant = 'page';` — a key under `lists` in the model's ListSchema.yaml (§6.17). */
function listVariantHost(project: Project, ctx: Ctx, parents: Map<PhpNode, PhpNode>, n: PhpNode, start: number, value: string): Host | undefined {
	const property = parents.get(n);
	if (property?.kind !== "property" || property.value !== n || property.name?.name !== "listVariant") return undefined;
	const cls = ancestors(n, parents).find(a => a.kind === "class");
	const name = cls?.name?.name;
	const controller = name ? findClass(project, resolveName(name, ctx)) : undefined;
	const model = controller && modelOf(project, controller);
	const lists = () => {
		if (!model) return undefined;
		const file = schemaFile(model, "ListSchema.yaml");
		const map = getPair(yamlFile(project, file)?.contents, "lists")?.value;
		return isMap(map) ? { file, map } : undefined;
	};
	return single(start, value,
		() => {
			const l = lists();
			const pair = l && getPair(l.map, value);
			return l && pair ? [keyTarget(l.file, pair)] : [];
		},
		() => lists()?.map.items.map(pair => ({ label: keyText(pair), kind: "reference", detail: "list variant" } as Variant)) ?? [],
		model ? `No list variant '${value}' in ${model.name}'s ListSchema.yaml` : undefined);
}

/** P15, P16: in a registry `formLayout`, a condition's key names one of the entry's fields, its value one of its options. */
function registryConditionHost(file: string, parents: Map<PhpNode, PhpNode>, n: PhpNode, start: number, value: string): Host | undefined {
	const keyed = ancestors(n, parents).filter(a => a.kind === "entry" && a.key);
	const at = keyed.findIndex(e => CONDITIONS.has(stringValue(e.key) ?? ""));
	if (at < 1) return undefined;
	const condition = keyed[at];
	// the entry of the condition's array that holds the string
	const fieldEntry = keyed[at - 1];
	if (parents.get(fieldEntry) !== condition.value) return undefined;
	const registry = registryEntryOf(keyed.slice(at), parents);
	const fieldsArray = registry && entry(registry, "fields")?.value;
	if (fieldsArray?.kind !== "array") return NONE;
	if (fieldEntry.key === n) return keyHost(file, fieldsArray, start, value, "No field '%s' in this entry's fields");
	if (at !== 1 || stringValue(condition.key) === "whenEmpty") return NONE;
	const v = fieldEntry.value;
	const item = parents.get(n);
	if (v !== n && !(v?.kind === "array" && item?.kind === "entry" && !item.key && parents.get(item) === v)) return NONE;
	const field = stringValue(fieldEntry.key);
	const options = (): OptionItem[] => {
		const declared = field === undefined ? undefined : entry(fieldsArray, field)?.value;
		const list = declared?.kind === "array" ? entry(declared, "options")?.value : undefined;
		return list?.kind === "array" ? phpOptions(file, list) : [];
	};
	return single(start, value,
		() => options().filter(o => o.value === value).map(o => o.target),
		() => options().map(o => ({ label: o.value, kind: "value", detail: o.title })));
}

/** The registry entry whose `formLayout` holds these entries (innermost first); undefined under `props` or a repeater's `item`. */
function registryEntryOf(keyed: PhpNode[], parents: Map<PhpNode, PhpNode>): PhpNode | undefined {
	for (const e of keyed) {
		const k = stringValue(e.key);
		const array = parents.get(e);
		if (k === "props" || (k === "item" && array?.kind === "array" && entry(array, "repeater"))) return undefined;
		if (k === "formLayout") return array?.kind === "array" ? array : undefined;
	}
	return undefined;
}

/** A registry field's `options`: strings, `'value' => 'Title'`, `['value' => …]` or a single-entry array. */
function phpOptions(file: string, list: PhpNode): OptionItem[] {
	return (list.items ?? []).flatMap((item: PhpNode): OptionItem[] => {
		if (item?.kind !== "entry") return [];
		if (item.key?.kind === "string") return [{ value: item.key.value, target: nodeTarget(file, item.key), title: stringValue(item.value) }];
		const v = item.value;
		if (v?.kind === "string") return [{ value: v.value, target: nodeTarget(file, v) }];
		if (v?.kind !== "array") return [];
		const explicit = entry(v, "value");
		if (explicit?.value?.kind === "string") {
			return [{ value: explicit.value.value, target: nodeTarget(file, explicit.value), title: stringValue(entry(v, "title")?.value) ?? stringValue(entry(v, "titleKey")?.value) }];
		}
		const only = entries(v);
		return only.length === 1 && (v.items?.length ?? 0) === 1 ? [{ value: only[0].key, target: nodeTarget(file, only[0].keyNode), title: stringValue(only[0].value) }] : [];
	});
}

/** P14: a field name in a registry entry's `formLayout`, against the same entry's `fields`. */
function registryFieldHost(file: string, parents: Map<PhpNode, PhpNode>, n: PhpNode, start: number, value: string, key: string | undefined): Host | undefined {
	const own = parents.get(n);
	const bare = own?.kind === "entry" && own.value === n && !own.key;
	const hasSibling = (e: PhpNode, k: string) => { const arr = parents.get(e); return arr?.kind === "array" && !!entry(arr, k); };
	const colspanItem = key === "item" && own?.kind === "entry" && hasSibling(own, "colspan");
	if (!bare && !colspanItem && key !== "field" && key !== "repeater") return undefined;
	let layout: PhpNode | undefined;
	for (const a of ancestors(n, parents)) {
		if (a.kind !== "entry") continue;
		const k = stringValue(a.key);
		// a repeater's `item` names fields relative to the item; conditions are registryConditionHost()'s
		if (k === "props" || CONDITIONS.has(k ?? "") || (k === "item" && hasSibling(a, "repeater"))) return undefined;
		if (k === "formLayout") {
			layout = a;
			break;
		}
	}
	const registryEntry = layout && parents.get(layout);
	const fieldsArray = registryEntry?.kind === "array" ? entry(registryEntry, "fields")?.value : undefined;
	if (fieldsArray?.kind !== "array") return undefined;
	return keyHost(file, fieldsArray, start, value, "No field '%s' in this entry's fields");
}

/** P3: the first string argument of `#[Restricted]` (SPEC §4.10, §6.10). */
function restrictedHost(project: Project, ctx: Ctx, parents: Map<PhpNode, PhpNode>, n: PhpNode, start: number, value: string): Host | undefined {
	const up = ancestors(n, parents);
	const attribute = up.find(a => a.kind === "attribute");
	if (!attribute || !nameOfAttr(attribute).endsWith("Restricted") || attribute.args?.find((a: PhpNode) => a.kind === "string") !== n) return undefined;
	const owner = up.find(a => a.kind === "method" || a.kind === "class");
	let permission = value;
	let scope = scopeOf(attribute);
	if (owner?.kind === "method") {
		const cls = up.find(a => a.kind === "class");
		const classAttr = restrictedOn(cls);
		const classScope = stringValue(classAttr?.args?.find((a: PhpNode) => a.kind === "string"))
			?? (cls?.name?.name ? (ctx.ns ? `${ctx.ns}\\${cls.name.name}` : cls.name.name) : "");
		permission = `${classScope}@${value}`;
		scope ??= classAttr ? scopeOf(classAttr) : undefined;
	}
	const set = permissionSet(project, scope);
	const langKey = [...set.langPrefix, permission];
	return {
		refs: [{
			start, end: start + value.length,
			targets: () => {
				const map = permissionMap(project, set);
				const key = map && entry(map.array, permission)?.keyNode;
				return [...key && map ? [nodeTarget(map.file, key)] : [], ...resolveLang(project, langKey).map(langTarget)];
			},
			variants: () => [],
		}],
		problems: () => {
			const out: Problem[] = [];
			const range = { start, end: start + value.length, severity: "weak" as const };
			const map = permissionMap(project, set);
			if (map && !entry(map.array, permission)) {
				out.push({ ...range, message: `'${permission}' is not in ${project.rel(map.file)} — run \`php artisan permissions:build --preserve\`` });
			}
			const found = new Set(resolveLang(project, langKey).map(x => x.locale));
			const missing = locales(project).filter(l => !found.has(l));
			if (missing.length) out.push({ ...range, message: `No ${langKey.join(".")} translation in: ${missing.join(", ")}` });
			return out;
		},
	};
}

const nameOfAttr = (attribute: PhpNode): string => String(attribute.name ?? "");

function restrictedOn(cls: PhpNode | undefined): PhpNode | undefined {
	for (const group of cls?.attrGroups ?? []) {
		const found = group.attrs?.find((a: PhpNode) => nameOfAttr(a).endsWith("Restricted"));
		if (found) return found;
	}
	return undefined;
}

function scopeOf(attribute: PhpNode): string | undefined {
	return stringValue(attribute.args?.find((a: PhpNode) => a.kind === "namedargument" && a.name === "scope")?.value);
}

/** P4–P6: mail template codes and placeholders (SPEC §6.11). */
function mailHost(project: Project, ast: PhpNode, parents: Map<PhpNode, PhpNode>, n: PhpNode, start: number, value: string, base: string): Host | Host[] | undefined {
	if (base === "mail-templates.php") {
		if (!value.includes("{{")) return undefined;
		const top = returnedArray(ast);
		const templateEntry = ancestors(n, parents).find(a => a.kind === "entry" && parents.get(a) === top);
		const code = stringValue(templateEntry?.key);
		if (!code) return undefined;
		return [...value.matchAll(PLACEHOLDER)].map(m => {
			const nameStart = start + m.index! + m[0].indexOf(m[1]);
			return placeholderHost(project, code, nameStart, m[1]);
		});
	}
	const call = mailCall(n, parents);
	if (call?.index === 0) return mailCodeHost(project, start, value);
	// `$code = 'x';` later passed as the code
	const assign = parents.get(n);
	if (assign?.kind === "assign" && assign.right === n && assign.left?.kind === "variable") {
		const fn = enclosingFunction(n, parents);
		let used = false;
		if (fn) walk(fn, c => {
			const arg = c.kind === "call" ? c.arguments?.[0] : undefined;
			if (arg?.kind === "variable" && arg.name === assign.left.name && mailCall(arg, parents)?.index === 0) used = true;
		});
		if (used) return mailCodeHost(project, start, value);
	}
	// a key of the data array: `render($code, ['user_name' => …])`
	const own = parents.get(n);
	if (own?.kind === "entry" && own.key === n) {
		const array = parents.get(own);
		const data = array && mailCall(array, parents);
		if (data?.index === 1 && callName(data.call) === "render") {
			const code = codeOf(data.call.arguments?.[0], parents);
			if (code) return placeholderHost(project, code, start, value);
		}
	}
	return undefined;
}

/** The mail call an expression is an argument of, with its position. */
function mailCall(arg: PhpNode, parents: Map<PhpNode, PhpNode>): { call: PhpNode; index: number } | undefined {
	const call = parents.get(arg);
	if (call?.kind !== "call" || !MAIL_METHODS.has(callName(call) ?? "")) return undefined;
	const index = call.arguments?.indexOf(arg) ?? -1;
	if (index < 0) return undefined;
	return MAIL_CLASSES.has(receiverClass(call, parents) ?? "") ? { call, index } : undefined;
}

const shortName = (name: string | undefined) => name?.split("\\").pop();

/** The short class name a method is called on, from what the surrounding code declares. */
function receiverClass(call: PhpNode, parents: Map<PhpNode, PhpNode>): string | undefined {
	const r = receiver(call);
	if (!r) return undefined;
	if (call.what.kind === "staticlookup") return r.kind === "name" ? shortName(r.name) : undefined;
	if (r.kind === "call") return createdClass(r);
	const fn = enclosingFunction(call, parents);
	if (r.kind === "variable") {
		const param = fn?.arguments?.find((p: PhpNode) => p.name?.name === r.name);
		if (param?.type?.kind === "name") return shortName(param.type.name);
		let found: string | undefined;
		if (fn) walk(fn, a => {
			if (!found && a.kind === "assign" && a.left?.kind === "variable" && a.left.name === r.name) found = createdClass(a.right);
		});
		return found;
	}
	if ((r.kind === "propertylookup" || r.kind === "nullsafepropertylookup") && r.what?.kind === "variable" && r.what.name === "this") {
		const prop = r.offset?.name;
		const cls = ancestors(call, parents).find(a => a.kind === "class");
		for (const member of cls?.body ?? []) {
			if (member.kind === "method" && member.name?.name === "__construct") {
				const p = member.arguments?.find((x: PhpNode) => x.name?.name === prop);
				if (p?.type?.kind === "name") return shortName(p.type.name);
			}
			if (member.kind === "propertystatement" && member.properties?.some((p: PhpNode) => p.name?.name === prop) && member.properties[0]?.type?.kind === "name") {
				return shortName(member.properties[0].type.name);
			}
		}
	}
	return undefined;
}

/** `new X`, `app(X::class)`, `resolve(X::class)`. */
function createdClass(e: PhpNode | undefined): string | undefined {
	if (e?.kind === "new" && e.what?.kind === "name") return shortName(e.what.name);
	if (e?.kind === "call" && ["app", "resolve", "make"].includes(callName(e) ?? "")) {
		const arg = e.arguments?.[0];
		if (arg?.kind === "staticlookup" && arg.offset?.name === "class" && arg.what?.kind === "name") return shortName(arg.what.name);
	}
	return undefined;
}

function enclosingFunction(n: PhpNode, parents: Map<PhpNode, PhpNode>): PhpNode | undefined {
	return ancestors(n, parents).find(a => a.kind === "method" || a.kind === "function" || a.kind === "closure" || a.kind === "arrowfunc");
}

function codeOf(arg: PhpNode | undefined, parents: Map<PhpNode, PhpNode>): string | undefined {
	if (arg?.kind === "string") return arg.value;
	if (arg?.kind !== "variable") return undefined;
	let found: string | undefined;
	const fn = enclosingFunction(arg, parents);
	if (fn) walk(fn, a => {
		if (!found && a.kind === "assign" && a.left?.kind === "variable" && a.left.name === arg.name) found = stringValue(a.right);
	});
	return found;
}

// ---------------------------------------------------------------- JS / Vue (§5.3, §5.4)

function jsHosts(project: Project, text: string): Host[] {
	const out: Host[] = [];
	for (const m of text.matchAll(TRANSLATE_CALL)) {
		out.push(frontendHost(project, m.index! + m[0].length - m[3].length - 1, m[3]));
	}
	for (const m of text.matchAll(QUOTED_ICON)) if (isIconName(m[2])) out.push(iconHost(project, m.index! + 1, m[2]));
	return out;
}

// ---------------------------------------------------------------- reference kinds (§6)

/** A single reference over `text`; `unknown` is reported when it resolves to nothing. */
function single(start: number, text: string, targets: () => Target[], variants: () => Variant[], unknown?: string, extra: Partial<Ref> = {}): Host {
	let cached: Target[] | undefined;
	const ref: Ref = { start, end: start + text.length, targets: () => cached ??= targets(), variants, ...extra };
	return {
		refs: [ref],
		problems: () => unknown && text && ref.targets().length === 0 ? [{ start, end: ref.end, severity: "warning", message: unknown }] : [],
	};
}

/** A key of a PHP array literal; `%s` in `unknown` is the value. */
function keyHost(file: string, array: PhpNode, start: number, value: string, unknown: string | undefined, detail = "field"): Host {
	return single(start, value,
		() => {
			const e = entry(array, value);
			return e ? [nodeTarget(file, e.keyNode)] : [];
		},
		() => entries(array).map(e => ({ label: e.key, kind: "reference", detail })),
		unknown?.replace("%s", value));
}

/** §6.1: one reference per segment; empty segments too, for completion. */
export function langHost(project: Project, start: number, key: string): Host {
	const trimmed = key.trimEnd();
	if (!trimmed || /::|[\s/${]/.test(trimmed)) return NONE;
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
			const found = new Set(resolveLang(project, segments).map(n => n.locale));
			const missing = locales(project).filter(l => !found.has(l));
			const range = { start, end: start + trimmed.length, addTranslation: { segments, locales: missing } };
			if (found.size === 0) {
				return inJson(project, trimmed) ? [] : [{ ...range, severity: "warning", message: `Unknown translation key '${trimmed}'` }];
			}
			return missing.length
				? [{ ...range, severity: "weak", message: `Translation '${trimmed}' missing in: ${missing.join(", ")}` }]
				: [];
		},
	};
}

/** §6.14: a frontend key, read by the SPA from `lang/<locale>.json` only; every segment resolves to the whole key. */
export function frontendHost(project: Project, start: number, key: string): Host {
	const trimmed = key.trimEnd();
	if (!trimmed || /::|[\s/${]/.test(trimmed)) return NONE;
	const segments = trimmed.split(".");
	let hits: ReturnType<typeof resolveJson> | undefined;
	const resolved = () => hits ??= resolveJson(project, trimmed);
	const refs: Ref[] = [];
	let offset = start;
	segments.forEach((segment, i) => {
		refs.push({
			start: offset,
			end: offset + segment.length,
			targets: () => segment ? resolved().map(jsonTarget) : [],
			variants: () => jsonVariants(project, segments.slice(0, i)),
			usage: i === segments.length - 1,
		});
		offset += segment.length + 1;
	});
	return {
		refs,
		problems: () => {
			if (segments.length < 2 || segments.some(s => !s)) return [];
			const found = new Set(resolved().map(h => h.locale));
			const missing = jsonLocales(project).filter(l => !found.has(l));
			const range = { start, end: start + trimmed.length, addTranslation: { segments, locales: missing, json: true } };
			if (found.size === 0) return [{ ...range, severity: "warning", message: `Unknown translation key '${trimmed}'` }];
			return missing.length
				? [{ ...range, severity: "weak", message: `Translation '${trimmed}' missing in: ${missing.join(", ")}` }]
				: [];
		},
	};
}

/** §6.2: a field path, `rel:` switching it to relation mode. */
export function fieldHost(project: Project, model: ClassInfo | undefined, start: number, text: string, mode: PathMode): Host {
	const trimmed = text.trimEnd();
	if (!trimmed || /\s/.test(trimmed)) return NONE;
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

/** §6.3 */
function slotHost(project: Project, model: ClassInfo, start: number, value: string): Host {
	const candidates = () => {
		const index = slotIndex(project);
		const files = reachable(index, pagesOfModel(project, model));
		const own = [...files].flatMap(f => index.slots.get(f) ?? []);
		return own.length ? own : [...index.slots.values()].flat();
	};
	return single(start, value,
		() => candidates().filter(s => s.name === value).map(s => s.target),
		() => [...new Map(candidates().map(s => [s.name, { label: s.name, kind: "slot", detail: path.basename(s.file) } as Variant])).values()],
		`No <template #${value}> in this domain's pages`);
}

/** §6.4 */
function resourceHost(project: Project, start: number, value: string): Host {
	return single(start, value,
		() => {
			const resource = routeIndex(project).resources.get(value);
			if (!resource) return [];
			const controller = controllerOfResource(project, resource);
			const model = controller && modelOf(project, controller);
			return [
				resource.target,
				...controller ? [controller.target] : [],
				...model ? schemaFilesOf(project, model).map(file => ({ file, start: 0, end: 0 })) : [],
			];
		},
		() => [...routeIndex(project).resources.keys()].map(label => ({ label, kind: "reference", detail: "resource" })),
		`Unknown resource '${value}' (no itti_resource_route)`);
}

/** §6.5 */
function tabTitleHost(project: Project, model: ClassInfo, repeater: string | undefined, start: number, value: string): Host {
	const itemFields = (): { map: YAMLMap; file: string } | undefined => {
		const field = repeater ? getPair(schemaFields(project, model), repeater)?.value : undefined;
		const item = getPair(field, "array-item")?.value;
		const map = getPair(item, "fields")?.value;
		return isMap(map) ? { map, file: path.join(path.dirname(model.file), "ModelSchema.yaml") } : undefined;
	};
	const host = single(start, value,
		() => {
			const f = itemFields();
			const pair = f && getPair(f.map, value);
			return f && pair ? [keyTarget(f.file, pair)] : [];
		},
		() => itemFields()?.map.items.map(p => ({ label: keyText(p), kind: "field", detail: "item field" } as Variant)) ?? []);
	return {
		refs: host.refs,
		problems: () => itemFields() && host.refs[0].targets().length === 0
			? [{ start, end: start + value.length, severity: "warning", message: `Repeater '${repeater}' items have no field '${value}'` }]
			: [],
	};
}

/** §6.13 */
function repeaterProblems(project: Project, model: ClassInfo, start: number, value: string): Problem[] {
	const declared = getPair(schemaFields(project, model), value)?.value;
	if (isMap(declared) && getPair(declared, "array-item")) return [];
	if (!isMap(declared) && !fields(project, model).has(value)) return [];
	return [{ start, end: start + value.length, severity: "warning", message: `'${value}' has no array-item in ModelSchema.yaml, so it cannot be a repeater` }];
}

/** §6.6 */
function routeHost(project: Project, start: number, value: string): Host {
	return single(start, value,
		() => {
			const t = findRoute(routeIndex(project), value);
			return t ? [t] : [];
		},
		() => [...routeIndex(project).routes.keys()].map(label => ({ label, kind: "reference", detail: "route" })),
		`Unknown route '${value}'`);
}

function routePatternHost(project: Project, start: number, value: string): Host {
	if (!value.endsWith(".*")) return routeHost(project, start, value);
	const prefix = value.slice(0, -2);
	const host = single(start, prefix,
		() => {
			const index = routeIndex(project);
			const target = index.resources.get(prefix)?.target ?? [...index.routes].find(([name]) => name.startsWith(`${prefix}.`))?.[1];
			return target ? [target] : [];
		},
		() => [...routeIndex(project).resources.keys()].map(label => ({ label, kind: "reference", detail: "resource" })));
	return {
		refs: host.refs,
		problems: () => host.refs[0].targets().length ? [] : [{ start, end: start + prefix.length, severity: "warning", message: `No route matches '${value}'` }],
	};
}

/** §6.7 */
function viewHost(project: Project, start: number, value: string, prefix = ""): Host {
	return single(start, value,
		() => {
			const file = viewIndex(project).get(prefix + value);
			return file ? [{ file, start: 0, end: 0 }] : [];
		},
		() => [...viewIndex(project).keys()].filter(k => k.startsWith(prefix)).map(k => ({ label: k.slice(prefix.length), kind: "file", detail: "view" })),
		value.includes("::") ? undefined : `View '${prefix + value}' not found`);
}

/** §6.8 */
function presetHost(project: Project, start: number, value: string): Host {
	const presets = () => {
		const found = configValue(project, "rich-text.presets");
		return found?.node.kind === "array" ? { file: found.file.file, array: found.node } : undefined;
	};
	return single(start, value,
		() => {
			const p = presets();
			const e = p && entry(p.array, value);
			return p && e ? [nodeTarget(p.file, e.keyNode)] : [];
		},
		() => presets() ? entries(presets()!.array).map(e => ({ label: e.key, kind: "reference", detail: "preset" })) : [],
		`Unknown rich-text preset '${value}' (config/rich-text.php)`);
}

/** §6.18: a key of `config('modules.modules')`. */
function moduleHost(project: Project, start: number, value: string): Host {
	const modules = () => {
		const found = configValue(project, "modules.modules");
		return found?.node.kind === "array" ? { file: found.file.file, array: found.node } : undefined;
	};
	return single(start, value,
		() => {
			const m = modules();
			const e = m && entry(m.array, value);
			return m && e ? [nodeTarget(m.file, e.keyNode)] : [];
		},
		() => modules() ? entries(modules()!.array).map(e => ({ label: e.key, kind: "reference", detail: "module" })) : [],
		modules() ? `Unknown module '${value}' (config/modules.php)` : undefined);
}

/** §6.9 */
function iconHost(project: Project, start: number, value: string): Host {
	return single(start, value,
		() => {
			const index = iconIndex(project);
			const t = index && iconTarget(index, value);
			return t ? [t] : [];
		},
		() => [...iconIndex(project)?.icons.keys() ?? []].map(name => ({ label: `mdi-${name}`, kind: "icon" })),
		iconIndex(project) ? `Unknown icon '${value}'` : undefined,
		{ icon: value });
}

/** §6.11 */
function mailCodeHost(project: Project, start: number, value: string): Host {
	const templates = mailTemplates(project);
	if (!templates) return NONE;
	return keyHost(templates.file, templates.array, start, value, "Unknown mail template '%s'", "mail template");
}

function placeholderHost(project: Project, code: string, start: number, value: string): Host {
	const placeholders = mailPlaceholders(project, code);
	if (!placeholders) return single(start, value, () => [], () => [], `Mail '${code}' declares no placeholder '${value}'`);
	return keyHost(placeholders.file, placeholders.array, start, value, `Mail '${code}' declares no placeholder '%s'`, "placeholder");
}
