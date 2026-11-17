import * as path from "node:path";
import { isMap, isScalar } from "yaml";
import { findClass } from "../support/classes";
import { controllers, domainOf, isController, modelOf, pagesOf, schemaFilesOf } from "../support/domains";
import { modelForSchemaFile } from "../support/models";
import { ctxOf, parsePhp, statements } from "../support/php";
import { norm, Project, Target } from "../support/project";
import { reachable, slotIndex, slotsIn } from "../support/vue";
import { parseYaml, yamlFile, yamlValues } from "../support/yaml";
import { SCHEMA_FILES } from "../support/domains";

/** A navigation marker (SPEC §7): shown at `start`, listing `targets`. */
export interface Marker {
	start: number;
	end: number;
	title: string;
	targets: Target[];
}

export function markersIn(project: Project, file: string, text: string): Marker[] {
	const ext = path.extname(file).toLowerCase();
	const out = ext === ".php" ? phpMarkers(project, text)
		: ext === ".yaml" && SCHEMA_FILES.includes(path.basename(file)) ? yamlMarkers(project, file, text)
		: ext === ".vue" ? slotMarkers(project, file, text)
		: [];
	return out.filter(m => m.targets.length > 0);
}

const notIn = (file: string) => (t: Target) => norm(t.file) !== norm(file);

/** On a CRUD controller's or a model's name. */
function phpMarkers(project: Project, text: string): Marker[] {
	const ast = parsePhp(text);
	if (!ast) return [];
	const ctx = ctxOf(ast);
	const out: Marker[] = [];
	for (const s of statements(ast)) {
		if (s.kind !== "class" || !s.name?.loc) continue;
		const cls = findClass(project, ctx.ns ? `${ctx.ns}\\${s.name.name}` : s.name.name);
		if (!cls) continue;
		const model = isController(project, cls) ? modelOf(project, cls) : schemaFilesOf(project, cls).length ? cls : undefined;
		if (!model) continue;
		out.push({
			start: s.name.loc.start.offset,
			end: s.name.loc.end.offset,
			title: `Domain of ${model.name}`,
			targets: domainOf(project, model).filter(notIn(cls.file)),
		});
	}
	return out;
}

/** On the first top-level key of a schema YAML. */
function yamlMarkers(project: Project, file: string, text: string): Marker[] {
	const first = parseYaml(text).contents;
	const key = isMap(first) ? first.items[0]?.key : undefined;
	const model = modelForSchemaFile(project, file);
	if (!isScalar(key) || !key.range || !model) return [];
	return [{ start: key.range[0], end: key.range[1], title: `Domain of ${model.name}`, targets: domainOf(project, model).filter(notIn(file)) }];
}

/** On `<template #x>` in a page or a component a page imports: the schema values that use it. */
function slotMarkers(project: Project, file: string, text: string): Marker[] {
	const slots = slotsIn(file, text);
	if (!slots.length) return [];
	const index = slotIndex(project);
	const self = norm(file);
	const yamls = [...new Set(controllers(project)
		.filter(c => [...reachable(index, pagesOf(project, c))].some(f => norm(f) === self))
		.flatMap(c => {
			const model = modelOf(project, c);
			return model ? schemaFilesOf(project, model) : [];
		}))];
	return slots.map(slot => ({
		start: slot.target.start,
		end: slot.target.end,
		title: `Schema uses of slot '${slot.name}'`,
		targets: yamls.flatMap(y => {
			const doc = yamlFile(project, y);
			const source = project.files.read(y) ?? "";
			return doc ? yamlValues(doc, source)
				.filter(v => v.text === slot.name && (["slot", "emptySlot"].includes(v.path[v.path.length - 1]) || v.path[v.path.length - 2] === "cells"))
				.map(v => ({ file: y, start: v.start, end: v.end })) : [];
		}),
	}));
}
