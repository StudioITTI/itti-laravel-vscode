# CLAUDE.md

VS Code extension for projects built on the StudioITTI Laravel template (`laravel-main` and its project
branches, e.g. `laravel-tenants`). It reimplements the PhpStorm plugin in
`../itti-laravel-intellij`.

## The spec is the contract

`docs/SPEC.md` is normative: which strings are references, what they resolve to, the exact diagnostic messages and
severities. It is a copy of `itti-laravel-intellij/docs/SPEC.md`; a behaviour change is made in the spec of both repos.
When unsure what the PhpStorm plugin does, read its Kotlin source, which the spec was checked against. Its §14
acceptance examples are the minimum test list.

## Commands

```shell
npm run compile       # type-check + bundle to dist/
npm run test:unit     # mocha over out/test/unit, no VS Code needed
npm test              # integration tests in a downloaded VS Code; fails if another VS Code instance is running
npm run vsix          # package
```

## Layout

- `src/extension.ts` — activation, file watching, invalidation.
- `src/support/` — editor-independent resolvers (SPEC §4): `php.ts` (php-parser helpers, `config()`), `lang.ts`,
  `classes.ts` (class index over `app/`), `models.ts`, `migrations.ts`, `fieldPath.ts`, `yaml.ts`, `routes.ts`,
  `views.ts`, `vue.ts` (slots and `.vue` imports, via `@vue/compiler-dom`), `icons.ts` (`@mdi/font`, glyphs drawn to
  SVG with opentype.js), `domains.ts`, `registries.ts` (permission sets, mail templates).
- `src/features/` — editor-independent host strings (SPEC §5–7): `hosts.ts` turns a file's text into references and
  problems; `markers.ts` the navigation markers; `lookup.ts` finds the reference or completion at an offset (a marker
  is inserted at the cursor, like IntelliJ's dummy identifier — anything matching a value's shape must allow for it).
  `usages.ts` finds declarations (SPEC §8.1), their usages by word search, and rename edits; `translations.ts` the
  add-translation edits (§10). Edits are plain `{file, start, end, text}`.
- `src/vscode/` — the thin VS Code adapters: definition, completion, diagnostics (`providers.ts`), code lenses and
  gutter icons (`extras.ts`), references, rename, the quick fix and the `itti.renameMethod` command (`refactor.ts`),
  self-update from GitHub releases (`updates.ts`).
  PHP method renames belong to the PHP extension; the command merges its edit with ours (SPEC §11).
- Keep `vscode` imports out of `support/` and `features/` so they stay unit-testable.
- Everything derived from files is memoised per `Project` and dropped by `invalidate()` (any PHP, JSON or
  ModelSchema change); parsed PHP ASTs are kept per file text across invalidations. The project may sit on a
  network share, so never read files in a per-reference path without caching.
- `src/test/unit/` — mocha tests over the resolvers against `test-fixtures/`.
- `src/test/integration/` — tests that need the VS Code API (providers, diagnostics).
- `test-fixtures/laravel/` — a minimal project tree (`artisan` marks its root).

## Conventions

- Tabs for indentation, double quotes, trailing commas on multi-line lists — as in the PhpStorm plugin.
- Parse with `php-parser`, `yaml` (with ranges) and `@vue/compiler-sfc`; the bundle is built by esbuild, so new runtime
  dependencies must bundle cleanly.
- Package versions are pinned exactly; pick releases at least two weeks old.
