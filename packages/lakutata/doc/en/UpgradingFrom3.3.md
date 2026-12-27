# Upgrading from Lakutata 3.3

This guide describes how to upgrade a project built on Lakutata 3.3 (3.3.0 to 3.3.4) to a later 3.x release: the
packages to upgrade together, the removed packaging options, and the changes that bring the new features of the
templates to projects created from them (the `web-next` and `web-nuxt` templates, and the container images of the
`service` and `web-*` templates). The application code itself does not change.

A project on Lakutata 2.x follows [Upgrading from Lakutata 2.x](UpgradingFrom2.md), and one on 1.x follows
[Upgrading from Lakutata 1.x](UpgradingFrom1.md).

## 1. The packages

Upgrade `lakutata` and every `@lakutata/*` package of the project together, including the development dependencies
`@lakutata/cli` and `@lakutata/builder`:

```bash
npm install lakutata@latest
npm install --save-dev @lakutata/cli@latest @lakutata/builder@latest
```

In a workspace, run these in the package that declares them (`-w app`). The builder and the framework must come from
the same release. The builder generates a table of the globs that the application passes to the framework, and an
older `@lakutata/core` or `@lakutata/orm` does not read it: the packed application would not find the modules that its
globs match, and no error is reported.

## 2. Executables compiled by Bun, and the removed packaging options

Bun compiles every executable into machine code; Node.js is no longer embedded in them. An application packed by
`lakutata package exe`, or by `lakutata package installer` with the runtime `node` (the default), therefore runs on Bun
(JavaScriptCore, with Bun's implementation of the Node.js APIs) instead of Node.js: check it against
[Bun's compatibility notes](https://bun.com/docs/compiler/compatibility) and run the executable before distributing it
([Packaging](Packaging.md), section 5). Bun is installed with `@lakutata/builder` (its optional dependencies), so the
project's `bun` package is no longer needed. A bundle still runs on Node.js; the container images of
the templates hold the executable (section 7).

| Before | Now |
|---|---|
| The executable `dist/<name>` (`dist/<name>.exe` on Windows), in one file | `dist/<name>/<name>`, with `native/` and `resources/` next to it when the application has them: update the scripts, the paths of the CI artifacts and the Dockerfiles that copy it |
| `--compile` of `package exe`, `"compile": true` in `lakutata.installer`, `buildExecutable({compile: true})` | Removed: every executable is compiled by Bun |
| `--layout file` and `--layout directory`, `layout` in the builder API | Removed: the executable is always in a directory. Nothing is extracted at the first run, and the executables do not read `LAKUTATA_NATIVE_DIR` |
| `--node-program`, `nodeProgram` in the builder API | Removed: no Node.js is embedded |
| `--no-minify` of `package exe`, `minify` of `buildExecutable()` | Removed: the code that Bun compiles is not minified. `--no-minify` of `package installer` applies to Electron and NW.js applications |
| `lakutata package exe --runtime bun`, `"runtime": "bun"` in `lakutata.installer`, `buildExecutable({runtime: 'bun'})` | Removed: `lakutata package exe` always compiles with Bun |
| `--external` of `package bundle`, `package exe` and `package installer`, and `external` in the builder API | Removed. Bun's built-in modules (`bun:sqlite`) are left to the runtime, and the builder finds the native addons; an addon whose loader the builder cannot follow is declared in `lakutata.addons` ([Packaging](Packaging.md), section 3) |
| An executable with a native addon built on the Node.js V8 API (better-sqlite3) | The build fails and names the package: use a package built on Node-API instead, and for SQLite the database type `sqlite` (section 6) |
| Executables for 32-bit systems | Not supported: the executables are made for 64-bit macOS, Windows and Linux |

The command line rejects the removed options as unknown options. The options `compile`, `layout`, `nodeProgram`,
`minify` and `runtime` of `buildExecutable()`, `nodeProgram` of `buildInstaller()`, and `compile` and `"runtime": "bun"`
in `lakutata.installer` fail with an error that names the option and what to do instead.

## 3. Globs in packed applications

The globs that the application passes to the framework as strings (the container's `objects`, a database's
`entities`, `migrations` and `subscribers`) are expanded when the application is packed, and the modules they match are
bundled with it. The builder follows the globs written in the application's own modules, from the application's
directory (`'./build/entities/*.js'`, `'@runtime/build/migrations/*.js'`) or from the module's directory
(`path.join(__dirname, 'entities/*.js')`). A packed application that reads any other glob, such as one assembled at run
time or one written with an alias of the application (`'@app/entities/*.js'`), throws an error naming the glob: write
it in one of these forms, or list the classes instead ([Packaging](Packaging.md), section 4).

## 4. Projects created from the `web-next` template

A 3.3 project keeps working after the packages are upgraded. Two changes bring the template's new behavior: in the
executable (`lakutata package exe`), the server code of Next.js is compiled with the application instead of being
loaded from its resources, and the packed application optimizes images on Windows too.

- In `packages/app/package.json`, declare the standalone build as code:

  ```json
  "lakutata": {
    "resources": [{"from": "../ui/.next/standalone", "to": "ui", "code": true}]
  }
  ```

- In `packages/ui/server/standalone.ts`, complete the files missing from sharp's packages in the standalone build.
  Next.js's file tracing copies sharp's addon but not the DLLs beside it on Windows, so images are not optimized there.
  Add the import and the function, and run the copy before `ui.json` is written:

  ```typescript
  import {createRequire} from 'node:module'

  /**
   * Copy the files of a directory which another one does not have (its own ones are kept)
   */
  function copyMissing(from: string, to: string): void {
      if (!statSync(from).isDirectory()) {
          if (!existsSync(to)) copyFileSync(from, to)
          return
      }
      mkdirSync(to, {recursive: true})
      for (const entry of readdirSync(from)) copyMissing(path.join(from, entry), path.join(to, entry))
  }

  //The packages of the addon of sharp (@img), whole: the trace of next takes the addon only, not the libraries next to
  //it which it loads (its DLLs on Windows)
  const images: string = path.join(standalone, 'node_modules', '@img')
  if (existsSync(images)) {
      const lookup: string[] = createRequire(path.join(ui, 'package.json')).resolve.paths('sharp') ?? []
      for (const name of readdirSync(images)) {
          const source: string | undefined = lookup.map((directory: string): string => path.join(directory, '@img', name)).find((directory: string): boolean => existsSync(directory))
          if (source) copyMissing(source, path.join(images, name))
      }
  }
  ```

Then rebuild the workspace (`npm run build`) before packing.

## 5. Projects created from the `web-nuxt` template

A 3.3 project keeps working after the packages are upgraded. Four changes bring the template's new behavior: the Nitro
build is bundled with the service (in the executable, compiled into machine code with it), the files of the pages are
inlined in it, and the packed application serves them as they were built. The `ui` package imports the build by its
path, so the application no longer declares it as a resource.

- In `packages/ui/nuxt.config.ts`, add `serveStatic: 'inline'` to `nitro`.
- Replace `packages/ui/server/index.js` with:

  ```javascript
  export default function renderUI() {
      const loaded = import('../.output/server/index.mjs').then((module) => module.listener, (error) => {
          //Not built yet: the entry of the build is missing (any other error is the one of the build)
          if (error?.code === 'ERR_MODULE_NOT_FOUND' && /[\\/]\.output[\\/]server[\\/]index\.mjs'/.test(String(error.message))) return undefined
          throw error
      })
      return (request, response, next) => {
          loaded.then((listener) => listener ? listener(request, response) : next()).catch(next)
      }
  }
  ```

  and, in `packages/ui/server/index.d.ts`, declare it as `export default function renderUI(): UIHandler`.
- In `packages/app/src/config/Config.ts`, pass `fallback: renderUI()`, and remove the import of `resourcesPath` and
  of `node:path` if nothing else uses them.
- In `packages/app/package.json`, remove `lakutata.resources`.

The server code of the Nuxt application cannot use top-level `await`, since the packed application is a CommonJS
module.

## 6. SQLite without a driver package

An application packed into an executable needs this step when it uses better-sqlite3; for the others it is optional.
The database type `sqlite` uses the SQLite built into the runtime: `node:sqlite` of Node.js 22.13 and later, and
`bun:sqlite` of Bun. It needs no driver package, it reads and writes the same database files as `better-sqlite3`, and
it is the type to use in executables, which cannot load better-sqlite3 ([Database drivers](DatabaseDrivers.md)). The SQLite store of the cache uses `node:sqlite` when better-sqlite3 is not
installed.

## 7. The container images of the `service` and `web-*` templates

The `Dockerfile` of these templates builds the image from the executable of the service, without Node.js
([Packaging](Packaging.md), section 7). To move a project created from one of them, on 3.3 or on 3.4, to this image,
change:

- the `Dockerfile` of section 7 of the packaging guide, with the name of the project, and `**/dist` in `.dockerignore`;
- in `packages/app/package.json`, a `bin` that names the executable after the project (`"bin": {"shop": "build/App.js"}`)
  and the script `"package:exe": "lakutata package exe"`;
- in the `package.json` of the project root, the script
  `"package:exe": "npm run build && npm run package:exe -w app -- --outdir ../../dist"`, and `@lakutata/builder` in the
  development dependencies, at the version of `@lakutata/cli`.

The service then runs on Bun: section 2 applies to it, and section 6 when it uses better-sqlite3. A project that keeps
its `Dockerfile` keeps running on Node.js in its image.

## 8. Checking the upgrade

- `npm run build` and the tests of the project pass.
- Pack the application as it is distributed (`npm run package`, `lakutata package exe` or `lakutata package installer`)
  and run the result from another directory: an executable runs on Bun, not on Node.js, and a packed application that
  reads a glob it does not have throws when it reads it.
