# Lakutata Packaging

A compiled application can be shipped without its `node_modules`, in three forms:

- a **bundle**: one JavaScript file that Node.js runs;
- an **executable**: the application compiled into machine code by Bun, which runs without Node.js installed;
- **installers**: system packages (deb, rpm, pkg, msi…) that install the executable, put its program in the PATH and can
  register it as a service ([Installers](Installers.md)).

A service is often deployed as a container image, which holds its executable (section 7).

`lakutata package bundle`, `package exe` and `package installer` build them with `@lakutata/builder`, which the project
installs (`npm install --save-dev @lakutata/builder`; templates that pack their application already include it).

A mobile application created from the `mobile-react` template is shipped differently: `lakutata mobile stage` bundles
its application for the Node.js that the mobile application embeds, and its native projects produce the release builds
for the stores (see the section "The packaging" in the README that the template provides for the project).

## 1. What is packed

- **The compiled application**: the output of `tsc` (which emits decorator metadata), not the TypeScript sources, so
  build it first. The entry is `--entry`, otherwise the `main` field of the `package.json`, otherwise `build/App.js`.
- **Its dependencies**, bundled by esbuild into one file, except native addons and files read by path (sections 3 and
  4). The framework's packages, and those built on it, are always bundled, so that there is one copy of the framework,
  its classes and its container.
- **CommonJS**: the bundle is a CommonJS file, so the application cannot use top-level `await`; await inside an async
  function instead.
- **Optional dependencies** that are not installed (drivers for the stores the application does not use) are left out:
  loading one throws at run time, as it would without the bundle.
- **Resources**: the other files the application reads at run time (a web interface's built pages, templates, data) are
  declared in its `package.json` (section 6).

## 2. Bundles

```bash
npm run build
npx lakutata package bundle      # dist/<name>.cjs
node dist/greet.cjs
```

```
✔ dist/greet.cjs (1.1 MB): node dist/greet.cjs
✔ dist/greet.native: the native addons (better-sqlite3) and the scripts run on their own (build/child.js), distributed with the bundle
✔ dist/greet.resources: the resources (texts), distributed with the bundle
```

The name is the first `bin` entry of the `package.json`, otherwise the package name without its scope. When needed, two
directories are written next to the bundle and must be shipped with it: `dist/<name>.native/` (native addons, scripts
run on their own, files read by path) and `dist/<name>.resources/` (the resources). Once moved together with them, the
bundle runs from any directory.

| Option | Meaning |
|---|---|
| `--entry <file>` | The compiled entry |
| `--outfile <file>` | The bundle, `dist/<name>.cjs` by default |
| `--no-minify` | Do not minify the bundle (class names are kept either way) |
| `--node <version>` | The Node.js version that runs the bundle (`18.10` for NW.js 0.70): the bundle is written in the syntax that this version reads; by default, the version running the tool |

The bundle also runs on that version when the application or its dependencies use built-in objects of a newer one. The
builder reads the syntax tree to find the built-in objects the code uses, and adds, at the start of the bundle and of
each script run on its own, implementations of those that version lacks: the objects and methods of ECMAScript and of
`URL` that Node.js gained after 18.10 (`Array.prototype.toSorted`, `Object.groupBy`, `Promise.withResolvers`, the
methods of `Set` and of the iterators, `Uint8Array.fromBase64`, `RegExp.escape`, `Error.isError`, `Symbol.dispose` and
`DisposableStack`, `URL.canParse`…), `Temporal` and `Float16Array`. Where the runtime has an implementation of its own,
that one is used. The same applies to the executables, for what Bun lacks; to the main process of Electron applications,
for what their Electron lacks; and to NW.js and mobile applications, for the Node.js they run on. The one exception is
`Intl.DateTimeFormat` where `Temporal` is added: it becomes temporal-polyfill's, which formats Temporal objects too and
dates as before. The `Float16Array` it adds is not one of the runtime's typed arrays (`ArrayBuffer.isView()` returns
`false` for it): pass its `buffer` to APIs that expect a typed array. A name built at run time (`globalThis['Tem' +
'poral']`) and the code of a worker started from a string are not detected.

## 3. Native addons

Packages holding `.node` files (better-sqlite3, the workspace addons made by
[`lakutata add --native`](NativeAddons.md)), and packages that load them through computed paths (sharp), cannot be
bundled. They are left out and laid out as in `node_modules` in `dist/<name>.native/`, with what they load at run time:

- all their files, and those of the packages that provide the shared libraries their addons link (such as sharp's
  libvips), but not their C and C++ sources and objects (better-sqlite3 holds the SQLite sources), nor what built them
  (the node-gyp and CMake files in `build/`, cargo's `target` directory, the static and import libraries);
- the JavaScript they load;
- the application's own addons (`createRequire(import.meta.url)('./x.node')`).

The packages' type declarations, source maps, TypeScript sources and documentation are left out. An addon is built for
the machine's platform and architecture, and needs the system libraries it was built for, so pack the application for
each platform on that platform.

In an executable (section 5), the JavaScript of these packages is compiled with the application: `native/` holds only
their addons, the libraries the addons link and their data files. The tool finds the file that a package loads through
its loader (`bindings`, `node-gyp-build`, `node-pre-gyp`), through a `.node` path written as a constant, alone or in a
lookup table, or through a path built from the module's directory
(`` path.join(__dirname, 'prebuilds', `${process.platform}-${process.arch}`, 'addon.node') ``). A package that computes
the path in another way fails the build; the error names the package, the file and the line. Declare its addon in
`lakutata.addons` of the `package.json`, as its path from the package's directory, or as the paths to try (the first
one that exists is loaded):

```json
{
  "lakutata": {
    "addons": {"some-sensor": "build/Release/sensor.node"}
  }
}
```

## 4. Files read by path

The bundle is not where the modules were: a script started on its own (a worker, a child process started by `fork()`) or
a file the application reads (`defaults.json`, a schema directory) would not be found next to it. The tool finds paths
built from a module's location, in the application's modules and in those of its packages, and rewrites them to point
into `dist/<name>.native/`:

| Path | |
|---|---|
| `new URL('./worker.js', import.meta.url)` | Also `pathToFileURL(__filename)` |
| `path.join(import.meta.dirname, 'child.js')`, `path.resolve(__dirname, '../schema')` | Also with `path.dirname(fileURLToPath(import.meta.url))` |
| `__dirname + '/worker.js'`, `` `${__dirname}/worker.js` `` | |
| `require.resolve('./worker')` | The extension is resolved as Node.js resolves it |
| `` path.join(__dirname, 'locales', `${lang}.json`) `` | Partly known: every file its pattern matches is shipped |

| The path names | |
|---|---|
| A script (`.js`, `.cjs`) | Bundled separately, with what it loads |
| Another file, a data directory | Copied |
| A directory that holds the module (`path.join(__dirname, '..')`: the application, its package) | Not shipped, with a warning: declare its files as resources |
| A directory that holds scripts or packages (`package.json`, `node_modules`) | Not shipped, with a warning: its scripts would need their packages at run time |
| Nothing yet (a directory the application creates) | Left unchanged |

```typescript
import {fork} from 'node:child_process'
import {readFileSync} from 'node:fs'
import path from 'node:path'

//Both are shipped: the script bundled on its own, the file copied
fork(path.join(import.meta.dirname, 'child.js'), ['one', 'two'])
const defaults: Record<string, unknown> = JSON.parse(readFileSync(new URL('./defaults.json', import.meta.url), 'utf8'))
```

The tool warns, with the file and line, about what it cannot follow in the application's modules: a worker whose path is
known only at run time (`new Worker(file)`) or relative to the current directory (`new Worker('./worker.js')`), and a
script that the application also imports (it would be bundled twice, with two copies of its module). Build these paths
from their module's directory, or ship the files as resources.

The globs that the application passes to the framework as strings (the `objects` of the container; the `entities`,
`migrations` and `subscribers` of a database) are expanded when it is packed: the modules they match are bundled with
it, and the framework takes them from the bundle instead of the disk. The tool follows the globs written in the
application's own modules, from the application's directory (`'./build/entities/*.js'`,
`'@runtime/build/migrations/*.js'`) or from the module's directory (`path.join(__dirname, 'entities/*.js')`); a glob
that matches nothing is packed as an empty list. It warns about a glob written with an alias of the application
(`'@app/entities/*.js'`), whose value is known only at run time: list the classes instead. A packed application throws
when it reads a glob that was not packed with it.

## 5. Executables

```bash
npx lakutata package exe    # dist/<name>/<name> (<name>.exe on Windows)
```

```
› Compiled into machine code by Bun 1.5.0
› Resources next to the executable: texts
› Scripts run on their own compiled into the executable: build/child.js
✔ dist/greet: the executable and what it loads, distributed together
✔ dist/greet/greet (darwin-arm64, 60.9 MB)
```

Bun compiles the application, its dependencies and the scripts it runs separately (workers, child processes) into
machine code. The executable runs without Node.js or Bun installed, and its runtime is Bun: JavaScriptCore, with Bun's
implementation of the Node.js APIs ([Bun's compatibility notes](https://bun.com/docs/compiler/compatibility)).
`dist/<name>/` holds it, with `native/` when the application has native addons or files read by path (the addons, the
libraries they link, their data files and the files of section 4) and `resources/` when it has resources: ship the
directory as a whole. The tool uses the Bun installed with `@lakutata/builder`, at the version that the builder
declares, not the Bun of the machine.

An executable is built for the platform it is built on. Build executables for other platforms on those platforms,
because their native addons are built there: a CI matrix of Linux, macOS and Windows machines, or, for Linux, a
container of each architecture (`docker run --platform linux/arm64`); the `cli` template's README shows both. The
platforms are the 64-bit ones: macOS (x64, arm64), Windows (x64, arm64), and Linux with glibc or musl (x64, arm64).

| Option | Meaning |
|---|---|
| `--outdir <directory>` | Where the directory of the executable is written, `dist` by default |
| `--entry <file>` | The compiled entry, as for a bundle |

- **Compiled code**: the scripts of a resource directory declared as code (section 6) are compiled too. Code the
  application generates at run time (`new Function`, `eval`), and other JavaScript it loads from disk, still runs, but
  is not compiled ahead of time. Some methods of the built-in objects are read-only: replacing one of them
  (`Array.prototype.includes`, `Promise.prototype.then`, `Object.keys`) throws a `TypeError`. Adding a property works,
  and so does replacing a global such as `globalThis.fetch`.
- **Cryptography**: the executable's `node:crypto` gains the algorithms Bun lacks, with the results and the error codes
  of Node.js (ChaCha20-Poly1305, AES in the CCM and OCB modes, SM2, SM3, SM4, Ed448, X448, secp256k1, the brainpool
  curves, DSA signatures…), and `crypto.subtle` gains Ed448, X448 and AES-OCB; the `@lakutata/crypto-compat` README
  lists them. The built-in objects Bun lacks are added as they are for the bundles (section 2).
- **Native addons**: the executables load only Node-API addons. A package whose addon is built on the V8 API of Node.js
  (better-sqlite3, for example) fails the build, which names it: use a package built on Node-API instead, and for
  SQLite the database type `sqlite` ([Database drivers](DatabaseDrivers.md)). On Alpine (musl), the executables need the
  system's `libstdc++` (`apk add libstdc++`).
- **Child processes**: an executable started for one of its scripts (`fork(path.join(import.meta.dirname, 'child.js'))`)
  runs that script with its arguments; `require.main` is that script, as in Node.js.
- **Environment**: `process.env.NODE_ENV` is read when the application runs, as in Node.js. Executables do not load the
  `.env` file or the `bunfig.toml` of the directory they run in; use `LAKUTATA_ENV_FILE` (section 6).
- **Icon and signature**: `lakutata.icon` in the `package.json` (a square PNG of 256 px or more) becomes the icon of
  Windows executables. macOS executables are signed ad hoc. Windows executables are not signed: sign them (signtool)
  before distributing them.

The container images of the `service` and `web-*` templates hold the executable of the service (section 7).

## 6. At run time

Resources are declared as a list of `{from, to}` objects in `lakutata.resources`: `from` is a file or directory in the
project (it may be outside the package, such as `../ui/dist`), and `to` is its path among the resources.

```json
{
  "lakutata": {
    "resources": [{"from": "../ui/dist", "to": "ui"}]
  }
}
```

A directory whose code the application runs, such as a framework's server build (the standalone build of Next.js in the
`web-next` template), is declared with `"code": true`:

```json
{
  "lakutata": {
    "resources": [{"from": "../ui/.next/standalone", "to": "ui", "code": true}]
  }
}
```

In an executable, the scripts of the directory (its `.js`, `.cjs` and `.mjs` files) are compiled into the executable
together with the application. The directory is still copied to the resources, because its
modules read their own files by path (manifests, JSON files, native addons). In each module, `__dirname`, `__filename`
and `import.meta.url` give its location in that copy, and requests are resolved against the copy as Node.js resolves
them; a script they resolve to is loaded from the executable. The application enters the directory through
`createRequire()` with a path in the copy, or through `require()` or `import()` with an absolute path into it. A package
that is not in the directory is not bundled from the project: loading it throws `MODULE_NOT_FOUND`. The other forms of
packaging (a bundle, Electron, NW.js) load the directory from the copy, as without the declaration.

`isPackaged()` and `resourcesPath()` (from `lakutata`) tell the application how it runs:

| How it runs | `isPackaged()` | `resourcesPath()` |
|---|---|---|
| Not packed (`node build/App.js`, `electron .`) | `false` | `undefined` |
| A bundle | `true` | `dist/<name>.resources` next to the bundle |
| An executable, or an installed application | `true` | `resources` next to the executable |
| A packaged Electron application | `true` | `main.resources` in Electron's resources |
| An NW.js application (run by `lakutata nwjs run`, or packaged) | `true` | `resources` in the application directory |

`resourcesPath()` returns the path even when the application declares no resources, so the directory may not exist.
The application chooses where to read its files from:

```typescript
import {createRequire} from 'node:module'
import path from 'node:path'
import {resourcesPath} from 'lakutata'

const resources: string | undefined = resourcesPath()
//The built pages of the "ui" package of the workspace: among the resources when packed, in its dist directory otherwise
const ui: string = resources ? path.join(resources, 'ui') : path.join(path.dirname(createRequire(import.meta.url).resolve('ui/package.json')), 'dist')
```

Every packed form loads the environment file named by `LAKUTATA_ENV_FILE` before the application launches. The file
holds `NAME=value` or `NAME="value"` lines, and comments (`#`). Its values replace variables that are already set.

```bash
LAKUTATA_ENV_FILE=/etc/greet.env ./greet
```

## 7. Container images

The `service` and `web-*` templates have a `Dockerfile` that builds the image from the executable of the application
(section 5): its build stage installs the dependencies and runs `npm run package:exe`, and the image holds the directory
of the executable on Alpine, without Node.js or `node_modules`. In a project named `shop`:

```dockerfile
# The build: the dependencies and the sources, compiled into machine code by Bun (npm run package:exe): dist/shop
# holds the executable and what it loads
FROM node:22-alpine AS build
WORKDIR /project
COPY . .
RUN npm ci --no-audit --no-fund && npm run package:exe

# The image: the executable, without Node.js, run by an unprivileged user; it needs the C++ library of the system
FROM alpine:3
RUN apk add --no-cache libstdc++ && adduser -D -H app
ENV NODE_ENV=production PORT=8080
COPY --from=build --chown=app:app /project/dist/shop /app
WORKDIR /app
USER app
EXPOSE 8080
# Whether the process answers: the dependencies (database, message broker) are not part of it, the service stays up
# while they recover
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/health" || exit 1
CMD ["/app/shop"]
```

- The executable is named after the project, by the `bin` of `packages/app/package.json`. The `package:exe` script of
  the project root makes it for the machine it runs on, in `dist/shop/`, as the build stage does in the container.
- The executable has the native addons of the dependencies in `native/` (section 5). A dependency that compiles its addon
  when it is installed needs the build tools in the build stage: add `RUN apk add --no-cache python3 make g++` before
  `npm ci`. A dependency whose addon is built on the V8 API of Node.js fails the build, which names it (section 5).
- The executables built on Alpine use musl and need the system's `libstdc++`, which the image installs.
- The health check calls `/health` on the port set by `PORT`, with Alpine's `wget`.
- The user `app` owns `/app`, the working directory, and runs the executable.

The `package.json` at the project root has two scripts that build the image:

```json
{
  "scripts": {
    "docker:build": "docker buildx build --provenance=false --sbom=false --tag shop:$npm_package_version --load .",
    "docker:push": "docker buildx build --platform linux/amd64 --provenance=false --sbom=false --tag $DOCKER_REPOSITORY:$npm_package_version --tag $DOCKER_REPOSITORY:latest --push ."
  }
}
```

`docker:build` builds the image for the local machine, and `docker:push` builds it for `linux/amd64` and pushes it to
the repository named by `DOCKER_REPOSITORY`, tagged with the project's version and `latest`:

```bash
docker login registry.example.com
DOCKER_REPOSITORY=registry.example.com/team/shop npm run docker:push
```

**Keep `--provenance=false --sbom=false`** in every command that builds an image to be pushed, including the ones that
you write for other projects or for a CI pipeline. By default, `docker buildx build` attaches a provenance attestation
to the image: the tag then refers to an index with an additional `unknown/unknown` entry, which some registries, such as
GitLab's, list as an invalid tag. The attestation stays with an image that is built first and pushed later with
`docker push`, so the options belong to the build.

An image for several platforms is always an index. Write it in Docker's format rather than in the OCI one, which some
registries also list as invalid:

```bash
docker buildx build --platform linux/amd64,linux/arm64 --provenance=false --sbom=false \
  --tag registry.example.com/team/shop:1.2.0 --output type=image,push=true,oci-mediatypes=false .
```

`docker buildx imagetools inspect registry.example.com/team/shop:1.2.0` shows what was pushed: the platforms of the
image, and no `unknown/unknown` entry.
