# CLAUDE.md

VS Code extension for projects built on the StudioITTI Laravel template (`laravel-main` and its project
branches, e.g. `laravel-tenants`). It reimplements the PhpStorm plugin in
`../intellij-idea-plugin`.

## The spec is the contract

`docs/SPEC.md` is normative: which strings are references, what they resolve to, the exact diagnostic messages and
severities. It is a copy of `intellij-idea-plugin/docs/SPEC.md`; a behaviour change is made in the spec of both repos.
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

- `src/extension.ts` — activation; registers the providers.
- `src/support/` — editor-independent resolvers (SPEC §4). Keep `vscode` imports out of here so they stay unit-testable.
- `src/test/unit/` — mocha tests over the resolvers against `test-fixtures/`.
- `src/test/integration/` — tests that need the VS Code API (providers, diagnostics).
- `test-fixtures/laravel/` — a minimal project tree (`artisan` marks its root).

## Conventions

- Tabs for indentation, double quotes, trailing commas on multi-line lists — as in the PhpStorm plugin.
- Parse with `php-parser`, `yaml` (with ranges) and `@vue/compiler-sfc`; the bundle is built by esbuild, so new runtime
  dependencies must bundle cleanly.
- Package versions are pinned exactly; pick releases at least two weeks old.
