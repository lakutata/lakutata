# 从 Lakutata 3.3 升级

本页说明如何将基于 Lakutata 3.3（3.3.0 至 3.3.4）的项目升级到之后的 3.x 版本：需要同时升级的包、已经去掉的打包选项，以及如何让由模板创建的项目用上模板的新功能（`web-next` 和 `web-nuxt` 模板，以及 `service` 和 `web-*` 模板的容器镜像）。应用本身的代码不需要修改。

Lakutata 2.x 的项目请参阅[从 Lakutata 2.x 升级](UpgradingFrom2.md)，1.x 的项目请参阅[从 Lakutata 1.x 升级](UpgradingFrom1.md)。

## 1. 包

请同时升级 `lakutata` 和项目中所有的 `@lakutata/*` 包，包括开发依赖 `@lakutata/cli` 和 `@lakutata/builder`：

```bash
npm install lakutata@latest
npm install --save-dev @lakutata/cli@latest @lakutata/builder@latest
```

在工作区中，请在声明这些包的那个包中执行（`-w app`）。打包工具和框架必须来自同一次发布：打包工具会为应用传给框架的 glob 生成一张对照表，而旧版本的 `@lakutata/core` 或 `@lakutata/orm` 不会读取这张表。这样打包后的应用就找不到 glob 匹配的模块，而且不会有任何报错。

## 2. 由 Bun 编译的可执行文件，以及去掉的打包选项

所有可执行文件都由 Bun 编译为机器码，其中不再嵌入 Node.js。因此，由 `lakutata package exe` 打包的应用，以及由 `lakutata package installer` 以运行时 `node`（默认）打包的应用，改为在 Bun（JavaScriptCore，以及 Bun 自身实现的 Node.js API）上运行，而不是在 Node.js 上运行：请对照 [Bun 的兼容性说明](https://bun.com/docs/compiler/compatibility) 检查应用，并在发布前运行一次可执行文件（见[打包](Packaging.md)第 5 节）。Bun 随 `@lakutata/builder` 一起安装（打包工具的可选依赖），因此项目不再需要 `bun` 包。单文件包仍由 Node.js 运行；模板的容器镜像中是可执行文件（见第 7 节）。

| 以前 | 现在 |
|---|---|
| 可执行文件 `dist/<name>`（Windows 上为 `dist/<name>.exe`），单个文件 | `dist/<name>/<name>`，应用有原生插件和资源时，旁边是 `native/` 和 `resources/`：请修改引用它的脚本、CI 产物的路径以及复制它的 Dockerfile |
| `package exe` 的 `--compile`、`lakutata.installer` 中的 `"compile": true`、`buildExecutable({compile: true})` | 已去掉：所有可执行文件都由 Bun 编译 |
| `--layout file` 和 `--layout directory`、打包工具 API 的 `layout` | 已去掉：可执行文件始终位于一个目录中。首次运行时不再解压任何内容，可执行文件也不再读取 `LAKUTATA_NATIVE_DIR` |
| `--node-program`、打包工具 API 的 `nodeProgram` | 已去掉：可执行文件中不嵌入 Node.js |
| `package exe` 的 `--no-minify`、`buildExecutable()` 的 `minify` | 已去掉：Bun 编译的代码不压缩。`package installer` 的 `--no-minify` 用于 Electron 和 NW.js 应用 |
| `lakutata package exe --runtime bun`、`lakutata.installer` 中的 `"runtime": "bun"`、`buildExecutable({runtime: 'bun'})` | 已去掉：`lakutata package exe` 始终由 Bun 编译 |
| `package bundle`、`package exe` 和 `package installer` 的 `--external`，以及打包工具 API 的 `external` | 已去掉。Bun 的内置模块（`bun:sqlite`）留给运行时提供，原生插件由打包工具找出；如果打包工具跟踪不了某个插件的加载方式，请在 `lakutata.addons` 中声明它（见[打包](Packaging.md)第 3 节） |
| 可执行文件中含有基于 Node.js V8 API 的原生插件（better-sqlite3） | 构建失败，错误信息会指出该包：请改用基于 Node-API 的包；使用 SQLite 时，请改用数据库类型 `sqlite`（第 6 节） |
| 32 位系统的可执行文件 | 不再支持：可执行文件面向 64 位的 macOS、Windows 和 Linux |

命令行会把去掉的选项当作未知选项拒绝。`buildExecutable()` 的 `compile`、`layout`、`nodeProgram`、`minify` 和 `runtime`，`buildInstaller()` 的 `nodeProgram`，以及 `lakutata.installer` 中的 `compile` 和 `"runtime": "bun"` 会报错，指出该选项以及应当如何修改。

## 3. 打包后应用中的 glob

应用以字符串形式传给框架的 glob（容器的 `objects`，数据库的 `entities`、`migrations` 和 `subscribers`）会在打包时展开，匹配到的模块与应用一起打包。打包工具跟踪的是应用自身模块中的 glob：从应用目录写起的（`'./build/entities/*.js'`、`'@runtime/build/migrations/*.js'`），或者从模块目录写起的（`path.join(__dirname, 'entities/*.js')`）。打包后的应用如果读取其他形式的 glob（例如运行时才拼出的 glob，或者用应用别名写的 glob，如 `'@app/entities/*.js'`），会抛出错误，错误信息中写明该 glob。请改用上面的写法，或者直接列出类（见[打包](Packaging.md)第 4 节）。

## 4. 由 `web-next` 模板创建的项目

升级包之后，3.3 的项目照常可用。做下面两处修改，就能用上模板的新功能：在可执行文件中（`lakutata package exe`），Next.js 的服务端代码与应用一起编译，不再从资源中加载；打包后的应用在 Windows 上也能优化图片。

- 在 `packages/app/package.json` 中，将 standalone 构建声明为代码：

  ```json
  "lakutata": {
    "resources": [{"from": "../ui/.next/standalone", "to": "ui", "code": true}]
  }
  ```

- 在 `packages/ui/server/standalone.ts` 中，补齐 standalone 构建中 sharp 各包缺少的文件。Next.js 的依赖跟踪只复制 sharp 的插件，不复制 Windows 上插件旁边的 DLL，因此在 Windows 上图片得不到优化。请加上下面的导入和函数，并在写入 `ui.json` 之前执行复制：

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

修改后，在打包前重新构建工作区（`npm run build`）。

## 5. 由 `web-nuxt` 模板创建的项目

升级包之后，3.3 的项目照常可用。做下面四处修改，就能用上模板的新功能：Nitro 的构建与服务一起打包（在可执行文件中一并编译为机器码），页面的文件内嵌在其中，打包后的应用按构建时的原样提供这些文件。`ui` 包按路径导入这份构建，所以应用不再把它声明为资源。

- 在 `packages/ui/nuxt.config.ts` 的 `nitro` 中添加 `serveStatic: 'inline'`。
- 将 `packages/ui/server/index.js` 替换为：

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

  并在 `packages/ui/server/index.d.ts` 中将它声明为 `export default function renderUI(): UIHandler`。
- 在 `packages/app/src/config/Config.ts` 中改为 `fallback: renderUI()`；如果 `resourcesPath` 和 `node:path` 的导入不再有其他用处，一并删除。
- 在 `packages/app/package.json` 中删除 `lakutata.resources`。

打包后的应用是 CommonJS 模块，因此 Nuxt 应用的服务端代码不能使用顶层 `await`。

## 6. 无需驱动包的 SQLite

打包为可执行文件且使用 better-sqlite3 的应用需要这一步，对其他应用是可选的。数据库类型 `sqlite` 使用运行时自带的 SQLite：Node.js 22.13 及以上版本的 `node:sqlite`，以及 Bun 的 `bun:sqlite`。它不需要安装驱动包，读写的数据库文件与 `better-sqlite3` 相同；可执行文件加载不了 better-sqlite3，因此应使用这个类型（见[数据库驱动](DatabaseDrivers.md)）。缓存的 SQLite 存储在没有安装 better-sqlite3 时使用 `node:sqlite`。

## 7. `service` 和 `web-*` 模板的容器镜像

这些模板的 `Dockerfile` 用服务的可执行文件构建镜像，镜像中没有 Node.js（见[打包](Packaging.md)第 7 节）。由这些模板创建的项目，无论基于 3.3 还是 3.4，都可以按以下方式改用这种镜像：

- 打包指南第 7 节中的 `Dockerfile`（换成项目的名称），并在 `.dockerignore` 中加入 `**/dist`；
- 在 `packages/app/package.json` 中加入以项目命名可执行文件的 `bin`（`"bin": {"shop": "build/App.js"}`）和脚本 `"package:exe": "lakutata package exe"`；
- 在项目根目录的 `package.json` 中加入脚本 `"package:exe": "npm run build && npm run package:exe -w app -- --outdir ../../dist"`，并在开发依赖中加入与 `@lakutata/cli` 版本相同的 `@lakutata/builder`。

这样，服务改为在 Bun 上运行：第 2 节同样适用于它；如果它使用 better-sqlite3，第 6 节也适用。保留原有 `Dockerfile` 的项目，其镜像中仍由 Node.js 运行服务。

## 8. 检查升级结果

- `npm run build` 和项目的测试通过。
- 按发布时的方式打包应用（`npm run package`、`lakutata package exe` 或 `lakutata package installer`），并在其他目录中运行打包结果：可执行文件在 Bun 上运行，而不是在 Node.js 上运行；打包后的应用读取没有随它打包的 glob 时会抛出错误。
