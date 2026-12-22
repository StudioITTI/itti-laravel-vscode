# itti-laravel-vscode Changelog

## [Unreleased]

## [0.2.0] - 2026-12-22

### Added

- Ctrl+click on a key in a lang file (PHP or JSON) goes to the same key in the other locales
- The extension offers new GitHub releases as updates; *ITTI: Check for Updates* checks right away

## [0.1.0] - 2026-12-17

Implements SPEC 1.3 — checked against laravel-main `958e40f0` and multi-tenant-modules `f76a4c36`.

### Added

- List variants: fields under `lists.<name>` in ListSchema.yaml are resolved and checked like `list`
- A list embed's `columns` resolve against the embedded resource's model
- `rel.create` resolves to its resource
- `protected ?string $listVariant` in a controller resolves to its `lists.<name>` key, with completion and an unknown-variant warning
- Layout conditions (`when`, `whenAny`, `whenNot`, `whenEmpty`): their keys are fields (relative to a repeater's item inside one), their values complete from the field's `options`; in schema YAML and block layouts
- `module:` gates resolve to `config/modules.php`, with completion and an unknown-module warning

### Fixed

- No false field warnings on condition values or inside a list embed (`sort: {field: asc}`)
- Columns of a table created under a `config()` name (`Schema::create(config('…', 'countries'), …)`)
