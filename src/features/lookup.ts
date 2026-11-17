import { Variant } from "../support/lang";
import { Project } from "../support/project";
import { Host, hostsIn, Ref } from "./hosts";

/** Inserted at the cursor before parsing, so an empty or half-typed value is still a string with a reference. */
export const MARKER = "IttiCompletionMarker";

/** The non-empty reference under `offset` (inclusive of its end, as a cursor right after a word is still on it). */
export function refAt(hosts: Host[], offset: number): Ref | undefined {
	for (const host of hosts) {
		for (const ref of host.refs) if (ref.start < ref.end && ref.start <= offset && offset <= ref.end) return ref;
	}
	return undefined;
}

/** What completion offers at `offset`, and the range (in the original text) an accepted item replaces. */
export function completionAt(project: Project, file: string, text: string, offset: number): { start: number; end: number; variants: Variant[] } | undefined {
	const copy = text.slice(0, offset) + MARKER + text.slice(offset);
	for (const host of hostsIn(project, file, copy)) {
		for (const ref of host.refs) {
			if (ref.start <= offset && offset + MARKER.length <= ref.end) {
				return { start: ref.start, end: ref.end - MARKER.length, variants: ref.variants() };
			}
		}
	}
	return undefined;
}
