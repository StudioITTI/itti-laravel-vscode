# ITTI Laravel Template Support for VS Code

Navigation, completion and checks for projects built on the StudioITTI Laravel template: translation keys, schema
field and `rel:` paths, slots, config registries, permissions, mail templates. The VS Code counterpart of the PhpStorm
plugin in `../intellij-idea-plugin`; what it must do is specified in `docs/SPEC.md`.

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

## Renaming PHP methods

F2 on a relation or accessor method is the PHP extension's rename, which does not know about the schema YAML. Use
*ITTI: Rename Method and Schema References* (editor context menu) instead: it runs the PHP extension's rename and also
rewrites the `rel:` paths and accessor-derived field names.
