import { Document, isMap, isScalar, isSeq, Node, Pair, parseDocument, Scalar, YAMLMap } from "yaml";
import { Project, Target } from "./project";

/** A scalar value in a YAML document, with its path from the root (`[]` for a sequence item). */
export interface YamlValue {
	node: Scalar;
	path: string[];
	/** the value's text, without quotes */
	start: number;
	end: number;
	text: string;
	/** the mapping the value sits in, when it is a mapping value */
	map?: YAMLMap;
	/** per path entry, the mapping holding that key (undefined for `[]`) */
	maps: (YAMLMap | undefined)[];
}

export function parseYaml(text: string): Document {
	return parseDocument(text, { keepSourceTokens: false, uniqueKeys: false });
}

export function keyText(pair: Pair): string {
	return isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
}

/** Every plain or quoted scalar value of the document (keys and block scalars excluded). */
export function yamlValues(doc: Document, source: string): YamlValue[] {
	const out: YamlValue[] = [];
	const add = (node: unknown, path: string[], maps: (YAMLMap | undefined)[]) => {
		if (isScalar(node)) {
			const range = valueRange(node);
			if (range) out.push({ node, path, start: range[0], end: range[1], text: source.slice(range[0], range[1]), map: maps[maps.length - 1], maps });
		}
		else visit(node, path, maps);
	};
	const visit = (node: unknown, path: string[], maps: (YAMLMap | undefined)[]) => {
		if (isMap(node)) {
			for (const pair of node.items) add(pair.value, [...path, keyText(pair)], [...maps, node]);
		}
		else if (isSeq(node)) {
			for (const item of node.items) add(item, [...path, "[]"], [...maps, undefined]);
		}
	};
	visit(doc.contents, [], []);
	return out;
}

/** A plain or quoted scalar mapping key, with the path of the mapping it is in. */
export interface YamlKey {
	pair: Pair;
	/** the path to the mapping holding the key */
	path: string[];
	start: number;
	end: number;
	text: string;
	/** per path entry, the mapping holding that key, then the mapping holding this one */
	maps: (YAMLMap | undefined)[];
}

/** Every plain or quoted scalar key of the document. */
export function yamlKeys(doc: Document, source: string): YamlKey[] {
	const out: YamlKey[] = [];
	const visit = (node: unknown, path: string[], maps: (YAMLMap | undefined)[]) => {
		if (isMap(node)) {
			for (const pair of node.items) {
				const range = isScalar(pair.key) ? valueRange(pair.key) : undefined;
				if (range) out.push({ pair, path, start: range[0], end: range[1], text: source.slice(range[0], range[1]), maps: [...maps, node] });
				visit(pair.value, [...path, keyText(pair)], [...maps, node]);
			}
		}
		else if (isSeq(node)) {
			for (const item of node.items) visit(item, [...path, "[]"], [...maps, undefined]);
		}
	};
	visit(doc.contents, [], []);
	return out;
}

/** A target over a scalar node. */
export function nodeRangeTarget(file: string, node: Node): Target {
	const range = node.range;
	return range ? { file, start: range[0], end: range[1] } : { file, start: 0, end: 0 };
}

function valueRange(node: Scalar): [number, number] | undefined {
	if (!node.range) return undefined;
	const [start, end] = node.range;
	switch (node.type) {
		case "PLAIN": return [start, end];
		case "QUOTE_DOUBLE": case "QUOTE_SINGLE": return [start + 1, end - 1];
		default: return undefined;
	}
}

export function getPair(map: unknown, key: string): Pair | undefined {
	return isMap(map) ? map.items.find(p => keyText(p) === key) : undefined;
}

export function keyTarget(file: string, pair: Pair): Target {
	const range = (pair.key as Node | null)?.range;
	return range ? { file, start: range[0], end: range[1] } : { file, start: 0, end: 0 };
}

export function yamlFile(project: Project, file: string): Document | undefined {
	return project.cached(`yaml:${file}`, () => {
		const text = project.files.read(file);
		return text === undefined ? undefined : parseYaml(text);
	});
}
