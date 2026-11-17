import * as fs from "node:fs";
import * as path from "node:path";

/** The Laravel project a file belongs to: the nearest ancestor directory holding `artisan` (SPEC §2). */
export function findRoot(file: string, exists: (p: string) => boolean = fs.existsSync): string | undefined {
	let dir = path.dirname(path.resolve(file));
	for (;;) {
		if (exists(path.join(dir, "artisan"))) return dir;
		const parent = path.dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}

/** One spelling per file, whoever names it (VS Code lowercases the drive letter, Node does not). */
export function norm(file: string): string {
	return path.resolve(file).replace(/^[A-Z]:/, d => d.toLowerCase());
}

/** Where text comes from: the editor's unsaved contents first, the disk otherwise. */
export interface Files {
	read(file: string): string | undefined;
	exists(file: string): boolean;
	/** Files under `dir`, recursively, whose name passes `filter`; sorted by path. */
	list(dir: string, filter: (name: string) => boolean): string[];
}

export class DiskFiles implements Files {
	readonly overlay = new Map<string, string>();

	read(file: string): string | undefined {
		const open = this.overlay.get(norm(file));
		if (open !== undefined) return open;
		try {
			return fs.readFileSync(file, "utf8");
		}
		catch {
			return undefined;
		}
	}

	exists(file: string): boolean {
		return this.overlay.has(norm(file)) || fs.existsSync(file);
	}

	list(dir: string, filter: (name: string) => boolean): string[] {
		const out: string[] = [];
		const visit = (d: string) => {
			let entries: fs.Dirent[];
			try {
				entries = fs.readdirSync(d, { withFileTypes: true });
			}
			catch {
				return;
			}
			for (const e of entries) {
				const p = path.join(d, e.name);
				if (e.isDirectory()) visit(p);
				else if (filter(e.name)) out.push(p);
			}
		};
		visit(dir);
		return out.sort();
	}
}

/** A Laravel project and everything derived from its files, rebuilt after `invalidate()`. */
export class Project {
	private memo = new Map<string, unknown>();

	constructor(readonly root: string, readonly files: Files) {}

	cached<T>(key: string, build: () => T): T {
		if (this.memo.has(key)) return this.memo.get(key) as T;
		const value = build();
		this.memo.set(key, value);
		return value;
	}

	invalidate(): void {
		this.memo.clear();
	}

	abs(relative: string): string {
		return path.join(this.root, relative);
	}

	/** Path relative to the root, with forward slashes. */
	rel(file: string): string {
		return path.relative(this.root, file).split(path.sep).join("/");
	}
}

/** Inserted at the cursor before parsing for completion, so an empty or half-typed value is still a string. */
export const COMPLETION_MARKER = "IttiCompletionMarker";

/** A place a reference resolves to: a range of a file (offsets), or the whole file (0, 0). */
export interface Target {
	file: string;
	start: number;
	end: number;
}
