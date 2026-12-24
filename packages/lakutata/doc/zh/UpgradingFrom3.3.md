# 从 Lakutata 3.3 升级

本页说明如何将基于 Lakutata 3.3（3.3.0 至 3.3.3）的项目升级到之后的 3.x 版本：需要同时升级的包、已经去掉的打包选项，以及如何让由 `web-next` 和 `web-nuxt` 模板创建的项目用上模板的新功能。应用本身的代码不需要修改。

Lakutata 2.x 的项目请参阅[从 Lakutata 2.x 升级](UpgradingFrom2.md)，1.x 的项目请参阅[从 Lakutata 1.x 升级](UpgradingFrom1.md)。

## 1. 包

请同时升级 `lakutata` 和项目中所有的 `@lakutata/*` 包，包括开发依赖 `@lakutata/cli` 和 `@lakutata/builder`：

```bash
npm install lakutata@latest
npm install --save-dev @lakutata/cli@latest @lakutata/builder@latest
```

在工作区中，请在声明这些包的那个包中执行（`-w app`）。打包工具和框架必须来自同一次发布：打包工具会为应用传给框架的 glob 生成一张对照表，而旧版本的 `@lakutata/core` 或 `@lakutata/orm` 不会读取这张表。这样打包后的应用就找不到 glob 匹配的模块，而且不会有任何报错。

## 2. 去掉的打包选项

| 以前 | 现在 |
|---|---|
| `lakutata package exe --runtime bun`、`lakutata.installer` 中的 `"runtime": "bun"`、`buildExecutable({runtime: 'bun'})` | `--compile`、`"compile": true`、`compile: true`：由 Bun 将应用编译为机器码。需要 Bun 1.5.0 或更高版本：优先使用项目中的 `bun` 包（`npm install --save-dev bun`），否则使用系统中的 `bun`（见[打包](Packaging.md)第 5 节） |
| `--runtime bun --layout file`：单个文件的 Bun 可执行文件 | 由 Bun 编译的可执行文件始终采用目录布局：可执行文件、`native/` 和 `resources/` |
| `package bundle`、`package exe` 和 `package installer` 的 `--external`，以及打包工具 API 的 `external` | 已去掉。Bun 的内置模块（`bun:sqlite`）留给运行时提供，原生插件由打包工具找出；使用 `--compile` 时，如果打包工具跟踪不了某个插件的加载方式，请在 `lakutata.addons` 中声明它（见[打包](Packaging.md)第 3 节） |

命令行会把去掉的选项当作未知选项拒绝；`"runtime": "bun"` 和打包工具 API 的 `runtime: 'bun'` 会报错，并指出改用 `compile`。

## 3. 打包后应用中的 glob

应用以字符串形式传给框架的 glob（容器的 `objects`，数据库的 `entities`、`migrations` 和 `subscribers`）会在打包时展开，匹配到的模块与应用一起打包。打包工具跟踪的是应用自身模块中的 glob：从应用目录写起的（`'./build/entities/*.js'`、`'@runtime/build/migrations/*.js'`），或者从模块目录写起的（`path.join(__dirname, 'entities/*.js')`）。打包后的应用如果读取其他形式的 glob（例如运行时才拼出的 glob，或者用应用别名写的 glob，如 `'@app/entities/*.js'`），会抛出错误，错误信息中写明该 glob。请改用上面的写法，或者直接列出类（见[打包](Packaging.md)第 4 节）。

## 4. 由 `web-next` 模板创建的项目

升级包之后，3.3 的项目照常可用。做下面两处修改，就能用上模板的新功能：使用 `lakutata package exe --compile` 时，Next.js 的服务端代码编译进可执行文件，不再从资源中加载；打包后的应用在 Windows 上也能优化图片。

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

升级包之后，3.3 的项目照常可用。做下面四处修改，就能用上模板的新功能：Nitro 的构建与服务一起打包（使用 `--compile` 时一并编译为机器码），页面的文件内嵌在其中，打包后的应用按构建时的原样提供这些文件。`ui` 包按路径导入这份构建，所以应用不再把它声明为资源。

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

这一步可选。数据库类型 `sqlite` 使用运行时自带的 SQLite：Node.js 22.13 及以上版本的 `node:sqlite`，以及 Bun 的 `bun:sqlite`。它不需要安装驱动包，读写的数据库文件与 `better-sqlite3` 相同；由 Bun 编译的可执行文件加载不了 better-sqlite3，因此应使用这个类型（见[数据库驱动](DatabaseDrivers.md)）。缓存的 SQLite 存储在没有安装 better-sqlite3 时使用 `node:sqlite`。

## 7. 检查升级结果

- `npm run build` 和项目的测试通过。
- 按发布时的方式打包应用（`npm run package`、`lakutata package exe` 或 `lakutata package installer`），并在其他目录中运行打包结果：打包后的应用读取没有随它打包的 glob 时会抛出错误。
