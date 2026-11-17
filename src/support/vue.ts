import { ElementNode, NodeTypes, parse } from "@vue/compiler-dom";
import * as path from "node:path";
import { Project, Target } from "./project";

export interface Slot {
	name: string;
	file: string;
	/** the `#name` / `v-slot:name` attribute */
	target: Target;
}

/** SPEC §4.8: slots filled by `<template #x>` directly inside a file's root component, and `.vue` imports. */
export interface SlotIndex {
	slots: Map<string, Slot[]>;
	imports: Map<string, string[]>;
}

const IMPORT = /import\s+\w+\s+from\s+["']([^"']+\.vue)["']/g;

export function slotIndex(project: Project): SlotIndex {
	return project.cached("vue:slots", () => {
		const index: SlotIndex = { slots: new Map(), imports: new Map() };
		for (const file of project.files.list(project.abs("resources/js"), n => n.endsWith(".vue"))) {
			const text = project.files.read(file) ?? "";
			index.slots.set(file, slotsIn(file, text));
			index.imports.set(file, [...text.matchAll(IMPORT)].map(m => path.resolve(path.dirname(file), m[1])));
		}
		return index;
	});
}

export function slotsIn(file: string, text: string): Slot[] {
	let root;
	try {
		root = parse(text, { parseMode: "sfc", onError: () => {} });
	}
	catch {
		return [];
	}
	const template = root.children.find((c): c is ElementNode => c.type === NodeTypes.ELEMENT && c.tag === "template");
	const out: Slot[] = [];
	for (const component of template?.children ?? []) {
		if (component.type !== NodeTypes.ELEMENT) continue;
		for (const child of component.children) {
			if (child.type !== NodeTypes.ELEMENT || child.tag !== "template") continue;
			for (const prop of child.props) {
				if (prop.type !== NodeTypes.DIRECTIVE || prop.name !== "slot") continue;
				const arg = prop.arg;
				if (arg?.type !== NodeTypes.SIMPLE_EXPRESSION || !arg.isStatic) continue;
				const start = prop.loc.start.offset;
				const nameLength = prop.loc.source.startsWith("#") ? 1 + arg.content.length : "v-slot:".length + arg.content.length;
				out.push({ name: arg.content, file, target: { file, start, end: start + nameLength } });
			}
		}
	}
	return out;
}

/** The files themselves and every `.vue` file they import, transitively. */
export function reachable(index: SlotIndex, from: string[]): Set<string> {
	const seen = new Set<string>();
	const queue = [...from];
	while (queue.length) {
		const f = queue.shift()!;
		if (seen.has(f)) continue;
		seen.add(f);
		queue.push(...index.imports.get(f) ?? []);
	}
	return seen;
}
