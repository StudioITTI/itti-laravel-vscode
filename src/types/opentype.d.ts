/** The part of opentype.js the icon previews use. */
declare module "opentype.js" {
	interface Path {
		toPathData(decimals?: number): string;
	}
	interface Glyph {
		getPath(x: number, y: number, fontSize: number): Path;
	}
	interface Font {
		unitsPerEm: number;
		ascender: number;
		charToGlyph(char: string): Glyph;
	}
	export function parse(buffer: ArrayBuffer): Font;
}
