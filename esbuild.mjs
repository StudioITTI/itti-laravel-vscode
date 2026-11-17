import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

/** Prints the markers the `npm: watch` task's problem matcher waits for. */
const watchMarkers = {
	name: "watch-markers",
	setup(build) {
		build.onStart(() => console.log("[watch] build started"));
		build.onEnd(result => {
			for (const { text, location } of result.errors) {
				console.error(`✘ [ERROR] ${text}`);
				if (location) console.error(`    ${location.file}:${location.line}:${location.column}:`);
			}
			console.log("[watch] build finished");
		});
	},
};

const ctx = await esbuild.context({
	entryPoints: ["src/extension.ts"],
	bundle: true,
	format: "cjs",
	platform: "node",
	target: "node22",
	minify: production,
	sourcemap: !production,
	sourcesContent: false,
	outfile: "dist/extension.js",
	external: ["vscode"],
	logLevel: "silent",
	plugins: [watchMarkers],
});

if (watch) {
	await ctx.watch();
}
else {
	await ctx.rebuild();
	await ctx.dispose();
}
