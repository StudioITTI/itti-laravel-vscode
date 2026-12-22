# ITTI Laravel Template Support for VS Code

Navigation, completion and checks for projects built on the StudioITTI Laravel template: translation keys, schema
field and `rel:` paths, slots, config registries, permissions, mail templates. The VS Code counterpart of the PhpStorm
plugin in `../itti-laravel-intellij`; what it must do is specified in `docs/SPEC.md`.

## Features

**Translation keys** (YAML `*Key` and PHP `'…Key' =>` in `resources/lang/<locale>/*.php`; `t()` / `$t()` / `__()` in
JS/Vue in `lang/<locale>.json`, the only file the SPA reads)
- Ctrl+click any segment → that key in every locale
- Ctrl+click a key in a lang file → the same key in the other locales
- Completion level by level
- Warnings: unknown key, missing in a locale
- Quick fix: add the key to the missing locales (the PHP or the JSON files)

**Schema YAML** (Model/List/EditSchema)
- Field names and `rel:` paths: Ctrl+click each segment to the relation, column, schema field or accessor; completion;
  unknown-field warnings; in `list`, its `lists.<name>` variants and a list embed's `columns` (the child's fields)
- Layout conditions (`when`, `whenAny`, `whenNot`, `whenEmpty`): keys are fields, values complete from the field's
  `options`
- `slot:` / `cells:` → the `<template #x>` in the page or a component it imports
- `list:` and `rel.create` → route line, controller, schemas
- `module:` → `config/modules.php` (multi-tenant projects)
- `tabTitle` → repeater item field
- `repeater:` without `array-item` → warning

**Config and PHP**
- `navigation.php` `route` / `active` → route declaration (prefixed and loop-built names included)
- Views, block partials, `view()` returns → Blade file
- `html-preset` → `rich-text.php`
- Block / popup `formLayout` → the entry's `fields`, conditions included
- `$listVariant` in a controller → its `lists.<name>` in ListSchema.yaml
- Mail template codes and placeholders → `mail-templates.php`, with checks
- `#[Restricted]` → permission map and translations, with checks (per-scope maps too)

**Icons**
- `mdi-…` anywhere: glyph in the gutter, completion with pictures, unknown-icon warning

**Navigation**
- Code lens "Domain of X" on models, controllers and schema files: model, schemas, controller, pages, route
- Code lens on Vue slot templates: the schema values that use the slot

**Find references and rename**
- Shift+F12 from methods, lang keys, columns, placeholders, permissions, schema keys, slots → all string usages
- F2 on lang keys (all locales), columns, placeholders, ModelSchema fields → renames every usage
- *ITTI: Rename Method and Schema References* (right-click in PHP) → PHP rename plus the YAML `rel:` paths and
  accessor names (see below)

## Installation

The extension is not on the VS Code Marketplace. Download the `.vsix` from the
[latest release](https://github.com/StudioITTI/itti-laravel-vscode/releases/latest) and install it with
*Extensions → ⋯ → Install from VSIX…*.

From then on it updates itself: in a Laravel project it checks for a new release at startup and daily, and offers to
install it. *ITTI: Check for Updates* checks right away.

## Develop

```shell
npm install
npm run watch         # rebuild dist/ on change
npm run test:unit     # resolver tests, plain Node
npm test              # integration tests in a downloaded VS Code (close other VS Code windows first)
npm run vsix          # build an installable .vsix
```

Press F5 in VS Code to start an Extension Development Host on the fixture project, or pick
"Run Extension (laravel-main)" to open the real one.

Install a build with *Extensions → ⋯ → Install from VSIX…*.

## Releasing

1. Raise the version (`npm version <version> --no-git-tag-version`) and move the notes under `## [Unreleased]` in
   `CHANGELOG.md` to its heading.
2. Push to `main`, then publish a GitHub release whose tag is exactly that version, e.g. `0.2.0`.
3. The Release workflow runs the unit tests and attaches the `.vsix` and `latest.json`, which installed copies read.

## Renaming PHP methods

F2 on a relation or accessor method is the PHP extension's rename, which does not know about the schema YAML. Use
*ITTI: Rename Method and Schema References* (editor context menu) instead: it runs the PHP extension's rename and also
rewrites the `rel:` paths and accessor-derived field names.
