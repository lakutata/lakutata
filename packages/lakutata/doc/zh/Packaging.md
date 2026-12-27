# Lakutata 打包

编译后的应用可以不附带 `node_modules` 发布，共有三种形式：

- **单文件包**（bundle）：一个由 Node.js 运行的 JavaScript 文件；
- **可执行文件**：由 Bun 编译为机器码的应用，无需安装 Node.js 即可运行；
- **安装包**：系统的软件包（deb、rpm、pkg、msi 等），用于安装可执行文件、将程序加入 PATH，并可将程序注册为服务（见[安装包](Installers.md)）。

服务也常以容器镜像的形式部署，镜像中是服务的可执行文件（见第 7 节）。

`lakutata package bundle`、`package exe` 和 `package installer` 借助 `@lakutata/builder` 生成上述三种形式，项目需要安装此构建器（`npm install --save-dev @lakutata/builder`；需要打包应用的模板已包含该依赖）。

`mobile-react` 模板的手机应用采用另一种方式发布。`lakutata mobile stage` 将应用打包为单文件包，供手机应用内嵌的 Node.js 运行；应用商店所需的发布版本由手机应用的原生工程构建（见模板为项目生成的 README 中的 The packaging 一节）。

## 1. 打包的内容

- **编译后的应用**：打包的是 `tsc` 的输出（`tsc` 会生成装饰器的元数据），而不是 TypeScript 源码，因此需要先构建应用。入口取 `--entry`；未指定时取 `package.json` 的 `main`；两者都没有时取 `build/App.js`。
- **应用的依赖**：由 esbuild 打包进同一个文件，原生插件和按路径读取的文件除外（第 3 节和第 4 节）。框架的包以及基于框架的包始终会打包进单文件包，以确保框架及其类和容器都只有一份。
- **CommonJS**：单文件包是 CommonJS 文件，因此应用无法使用顶层 `await`，请改为在异步函数中 await。
- **未安装的可选依赖**（应用未使用的存储驱动）会被排除，运行时加载这类依赖会抛出异常，与不打包时相同。
- **资源**：应用运行时读取的其他文件（Web 界面构建后的页面、模板、数据）在 `package.json` 中声明（第 6 节）。

## 2. 单文件包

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

文件名取 `package.json` 中第一个 `bin` 的名称，未声明时取去掉作用域的包名。需要时，单文件包旁边还会生成两个目录，二者必须与单文件包一起发布：`dist/<name>.native/`（原生插件、单独运行的脚本、按路径读取的文件）和 `dist/<name>.resources/`（资源）。与这两个目录一起移动后，单文件包可以在任何目录中运行。

| 选项 | 含义 |
|---|---|
| `--entry <file>` | 编译后的入口 |
| `--outfile <file>` | 单文件包的路径，默认 `dist/<name>.cjs` |
| `--no-minify` | 不压缩（无论是否压缩，类名都会保留） |
| `--node <version>` | 运行单文件包的 Node.js 版本（NW.js 0.70 为 `18.10`）：单文件包采用该版本支持的语法生成；默认为运行本工具的 Node.js 版本 |

应用或其依赖用到更新版本的内置对象时，单文件包在该版本上同样可以运行。打包工具根据语法树找出代码用到的内置对象，并在单文件包和每个单独运行的脚本的开头补上该版本所缺对象的实现：Node.js 在 18.10 之后新增的 ECMAScript 和 `URL` 的对象和方法（`Array.prototype.toSorted`、`Object.groupBy`、`Promise.withResolvers`、`Set` 和迭代器的方法、`Uint8Array.fromBase64`、`RegExp.escape`、`Error.isError`、`Symbol.dispose` 和 `DisposableStack`、`URL.canParse` 等），以及 `Temporal` 和 `Float16Array`。运行时自带实现的，仍使用自带的实现。可执行文件按 Bun 缺少的内置对象处理，Electron 应用的主进程按其 Electron 缺少的处理，NW.js 应用和移动端应用按其运行的 Node.js 处理。唯一的例外是补上 `Temporal` 时的 `Intl.DateTimeFormat`：它换成 temporal-polyfill 的实现，也能格式化 Temporal 对象，格式化日期的结果与原来相同。补上的 `Float16Array` 不是运行时的类型化数组（`ArrayBuffer.isView()` 对它返回 `false`），需要类型化数组的 API，请传入它的 `buffer`。运行时才拼出的名称（`globalThis['Tem' + 'poral']`）和从字符串启动的 worker 的代码不在查找范围内。

## 3. 原生插件

含有 `.node` 文件的包（better-sqlite3，以及工作区中由 [`lakutata add --native`](NativeAddons.md) 创建的插件），以及通过计算出的路径加载此类文件的包（sharp），无法打包进单文件包。这些包会被排除在外，按 `node_modules` 的结构放入 `dist/<name>.native/`，连同其在运行时加载的内容：

- 这些包的全部文件，以及插件所链接共享库的所在包（例如 sharp 的 libvips）的全部文件。其中不包括 C 和 C++ 的源码与目标文件（better-sqlite3 带有 SQLite 的源码），也不包括构建时产生的文件（`build/` 中 node-gyp 和 CMake 的文件、cargo 的 `target` 目录、静态库和导入库）；
- 这些包加载的 JavaScript；
- 应用自身的插件（`createRequire(import.meta.url)('./x.node')`）。

这些包的类型声明、source map、TypeScript 源码和文档会被排除。插件针对本机的平台和架构构建，并依赖构建时所针对的系统库，因此每个平台的应用需要在该平台上打包。

在可执行文件中（见第 5 节），这些包的 JavaScript 与应用一起编译，`native/` 中只有它们的插件、插件链接的库和数据文件。工具会找出包加载的文件：通过加载器（`bindings`、`node-gyp-build`、`node-pre-gyp`）加载的文件，以常量写出的 `.node` 路径（单独写出或写在查找表中），以及由模块所在目录构造的路径（`` path.join(__dirname, 'prebuilds', `${process.platform}-${process.arch}`, 'addon.node') ``）。如果某个包以其他方式计算路径，构建会失败，错误信息会指出该包、所在的文件和行号。这时请在 `package.json` 的 `lakutata.addons` 中声明它的插件：写出插件相对于包目录的路径，或者列出依次尝试的路径（加载第一个存在的文件）：

```json
{
  "lakutata": {
    "addons": {"some-sensor": "build/Release/sensor.node"}
  }
}
```

## 4. 按路径读取的文件

单文件包并不位于原先各个模块所在的位置，因此在单文件包旁边无法找到单独启动的脚本（worker、`fork()` 的子进程）或应用读取的文件（`defaults.json`、一个存放 schema 的目录）。工具会在应用的模块和应用所用包的模块中，找出由模块位置构造的路径，并将这些路径改写为指向 `dist/<name>.native/` 中的文件：

| 路径 | |
|---|---|
| `new URL('./worker.js', import.meta.url)` | 也包括 `pathToFileURL(__filename)` |
| `path.join(import.meta.dirname, 'child.js')`、`path.resolve(__dirname, '../schema')` | 也包括使用 `path.dirname(fileURLToPath(import.meta.url))` 的写法 |
| `__dirname + '/worker.js'`、`` `${__dirname}/worker.js` `` | |
| `require.resolve('./worker')` | 扩展名按 Node.js 的方式查找 |
| `` path.join(__dirname, 'locales', `${lang}.json`) `` | 部分已知：发布与该模式匹配的所有文件 |

| 路径指向 | |
|---|---|
| 脚本（`.js`、`.cjs`） | 单独打包，连同其加载的内容 |
| 其他文件、存放数据的目录 | 复制 |
| 包含该模块的目录（`path.join(__dirname, '..')`：应用、模块所在的包） | 不发布，并发出警告：请将其中的文件声明为资源 |
| 包含脚本或包的目录（`package.json`、`node_modules`） | 不发布，并发出警告：其中的脚本在运行时需要各自的包 |
| 尚不存在的路径（应用运行时创建的目录） | 保持原样 |

```typescript
import {fork} from 'node:child_process'
import {readFileSync} from 'node:fs'
import path from 'node:path'

//两者都会发布：脚本单独打包，文件被复制
fork(path.join(import.meta.dirname, 'child.js'), ['one', 'two'])
const defaults: Record<string, unknown> = JSON.parse(readFileSync(new URL('./defaults.json', import.meta.url), 'utf8'))
```

对于应用模块中以下无法跟踪的写法，工具会发出警告，并指出所在的文件和行号：路径仅在运行时才能确定的 worker（`new Worker(file)`）或相对于当前目录的 worker（`new Worker('./worker.js')`），以及应用同时又导入的脚本（该脚本会被打包两次，其模块存在两份副本）。请从模块所在的目录构造这些路径，或者将这些文件作为资源发布。

应用以字符串形式传给框架的 glob（容器的 `objects`，数据库的 `entities`、`migrations` 和 `subscribers`）会在打包时展开：匹配到的模块与应用一起打包，框架从打包结果而不是磁盘中读取它们。工具处理写在应用自身模块中的 glob，路径可以相对于应用目录（`'./build/entities/*.js'`、`'@runtime/build/migrations/*.js'`），也可以相对于模块所在的目录（`path.join(__dirname, 'entities/*.js')`）；匹配不到文件的 glob 打包为空列表。用应用的别名写的 glob（`'@app/entities/*.js'`）在运行时才能确定其值，工具会对此发出警告，请改为列出这些类。打包后的应用读取未随应用打包的 glob 时会抛出错误。

## 5. 可执行文件

```bash
npx lakutata package exe    # dist/<name>/<name>（Windows 上是 <name>.exe）
```

```
› Compiled into machine code by Bun 1.5.0
› Resources next to the executable: texts
› Scripts run on their own compiled into the executable: build/child.js
✔ dist/greet: the executable and what it loads, distributed together
✔ dist/greet/greet (darwin-arm64, 60.9 MB)
```

Bun 将应用、它依赖的包以及应用单独运行的脚本（worker、子进程）编译为机器码。生成的可执行文件无需安装 Node.js 或 Bun 即可运行，其运行时为 Bun：JavaScriptCore，以及 Bun 自身实现的 Node.js API（见 [Bun 的兼容性说明](https://bun.com/docs/compiler/compatibility)）。可执行文件位于 `dist/<name>/` 中；应用有原生插件或按路径读取的文件时，旁边有 `native/`（插件、插件链接的库、数据文件以及第 4 节所述的文件），应用有资源时，旁边有 `resources/`。请将整个目录一并发布。工具使用随 `@lakutata/builder` 一起安装的 Bun，版本由构建器声明，而不是本机上的 Bun。

可执行文件只能针对制作时所在的平台生成。其他平台的可执行文件需要在相应平台上制作，因为其原生插件需要在该平台上构建。为此，可以使用 CI 的矩阵（Linux、macOS、Windows 的机器），Linux 也可以使用对应架构的容器（`docker run --platform linux/arm64`）；`cli` 模板的 README 给出了这两种做法。支持的平台均为 64 位：macOS（x64、arm64）、Windows（x64、arm64），以及使用 glibc 或 musl 的 Linux（x64、arm64）。

| 选项 | 含义 |
|---|---|
| `--outdir <directory>` | 输出目录，默认 `dist`（可执行文件在其中的 `<name>/` 下） |
| `--entry <file>` | 应用编译后的入口，与单文件包相同 |

- **编译的代码**：声明为代码的资源目录（见第 6 节）中的脚本也一并编译。应用在运行时生成的代码（`new Function`、`eval`）以及从磁盘加载的其他 JavaScript 照常运行，但不会预先编译。内置对象的部分方法是只读的：替换这些方法（`Array.prototype.includes`、`Promise.prototype.then`、`Object.keys`）会抛出 `TypeError`；添加属性，以及替换 `globalThis.fetch` 这样的全局对象，则不受影响。
- **加密算法**：可执行文件的 `node:crypto` 补上 Bun 缺少的算法，结果和错误码与 Node.js 相同（ChaCha20-Poly1305、CCM 和 OCB 模式的 AES、SM2、SM3、SM4、Ed448、X448、secp256k1、brainpool 曲线、DSA 签名等），`crypto.subtle` 补上 Ed448、X448 和 AES-OCB；`@lakutata/crypto-compat` 的 README 列出了这些算法。Bun 缺少的内置对象与单文件包一样补上（第 2 节）。
- **原生插件**：可执行文件只能加载基于 Node-API 的插件。如果某个包的插件基于 Node.js 的 V8 API（例如 better-sqlite3），构建会失败，错误信息会指出该包：请改用基于 Node-API 的包；使用 SQLite 时，请改用数据库类型 `sqlite`（见[数据库驱动](DatabaseDrivers.md)）。在 Alpine（musl）上，可执行文件需要系统中的 `libstdc++`（`apk add libstdc++`）。
- **子进程**：可执行文件被启动以运行其中的某个脚本时（`fork(path.join(import.meta.dirname, 'child.js'))`），会运行该脚本并传入其参数；`require.main` 即为该脚本，与 Node.js 中的行为一致。
- **环境**：`process.env.NODE_ENV` 在应用运行时读取，与 Node.js 中相同。可执行文件不会加载运行时所在目录中的 `.env` 和 `bunfig.toml`，请改用 `LAKUTATA_ENV_FILE`（第 6 节）。
- **图标与签名**：`package.json` 中的 `lakutata.icon`（256 像素或更大的正方形 PNG）会用作 Windows 可执行文件的图标。macOS 的可执行文件使用临时签名（ad hoc）。Windows 的可执行文件没有签名，发布前请用 signtool 签名。

`service` 和 `web-*` 模板的容器镜像中是服务的可执行文件（见第 7 节）。

## 6. 运行时

资源在 `lakutata.resources` 中声明为由 `{from, to}` 对象组成的列表：`from` 是项目中的文件或目录（可以位于包以外，例如 `../ui/dist`），`to` 是该文件或目录在资源中的路径。

```json
{
  "lakutata": {
    "resources": [{"from": "../ui/dist", "to": "ui"}]
  }
}
```

如果应用要运行某个目录中的代码，例如框架构建出的服务端目录（`web-next` 模板中 Next.js 的 standalone 构建），请用 `"code": true` 声明该目录：

```json
{
  "lakutata": {
    "resources": [{"from": "../ui/.next/standalone", "to": "ui", "code": true}]
  }
}
```

在可执行文件中，该目录中的脚本（`.js`、`.cjs` 和 `.mjs` 文件）与应用一起编译进可执行文件。该目录仍会复制到资源中，因为其中的模块要按路径读取自己的文件（manifest、JSON 文件、原生插件）。每个模块的 `__dirname`、`__filename` 和 `import.meta.url` 指向它在这份副本中的位置，模块发出的请求按 Node.js 的规则在副本上解析，解析到的脚本则从可执行文件中加载。应用可以用 `createRequire()` 传入副本中的路径进入该目录，也可以对指向副本的绝对路径使用 `require()` 或 `import()`。目录中没有的包不会从项目中打包进来：加载这样的包会抛出 `MODULE_NOT_FOUND`。其他打包形式（单文件包、Electron、NW.js）与未声明时一样，从副本加载该目录。

`isPackaged()` 和 `resourcesPath()`（来自 `lakutata`）反映应用的运行方式：

| 运行方式 | `isPackaged()` | `resourcesPath()` |
|---|---|---|
| 未打包（`node build/App.js`、`electron .`） | `false` | `undefined` |
| 单文件包 | `true` | 单文件包旁边的 `dist/<name>.resources` |
| 可执行文件，或已安装的应用 | `true` | 可执行文件旁边的 `resources` |
| 打包后的 Electron 应用 | `true` | Electron 资源目录中的 `main.resources` |
| NW.js 应用（由 `lakutata nwjs run` 运行，或已打包） | `true` | 应用目录中的 `resources` |

即使应用没有声明资源，`resourcesPath()` 也会返回路径，因此该目录可能并不存在。从何处读取文件由应用自行决定：

```typescript
import {createRequire} from 'node:module'
import path from 'node:path'
import {resourcesPath} from 'lakutata'

const resources: string | undefined = resourcesPath()
//工作区中 "ui" 包构建好的页面：打包后在资源中，否则在它的 dist 目录中
const ui: string = resources ? path.join(resources, 'ui') : path.join(path.dirname(createRequire(import.meta.url).resolve('ui/package.json')), 'dist')
```

所有打包形式都会在应用启动前加载 `LAKUTATA_ENV_FILE` 指定的环境文件。该文件每行为 `NAME=value` 或 `NAME="value"`，以 `#` 开头的行是注释。文件中的值会替换已设置的同名环境变量。

```bash
LAKUTATA_ENV_FILE=/etc/greet.env ./greet
```

## 7. 容器镜像

`service` 和 `web-*` 模板带有 `Dockerfile`，用应用的可执行文件（第 5 节）构建镜像：构建阶段安装依赖并运行 `npm run package:exe`，镜像以 Alpine 为基础，只包含可执行文件所在的目录，没有 Node.js，也没有 `node_modules`。以名为 `shop` 的项目为例：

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

- 可执行文件以项目命名，名称来自 `packages/app/package.json` 的 `bin`。项目根目录的 `package:exe` 脚本为运行它的机器制作可执行文件，输出到 `dist/shop/`，与容器中构建阶段的做法相同。
- 可执行文件将依赖的原生插件放在 `native/` 中（第 5 节）。如果某个依赖在安装时编译原生插件，构建阶段需要构建工具：在 `npm ci` 之前加入 `RUN apk add --no-cache python3 make g++`。依赖的原生插件若基于 Node.js 的 V8 API 构建，构建会失败，并指出是哪个包（第 5 节）。
- 在 Alpine 上构建的可执行文件使用 musl，需要系统的 `libstdc++`，镜像会安装它。
- 健康检查用 Alpine 的 `wget` 访问 `PORT` 所设端口上的 `/health`。
- 用户 `app` 拥有工作目录 `/app`，并运行可执行文件。

项目根目录的 `package.json` 提供两个构建镜像的脚本：

```json
{
  "scripts": {
    "docker:build": "docker buildx build --provenance=false --sbom=false --tag shop:$npm_package_version --load .",
    "docker:push": "docker buildx build --platform linux/amd64 --provenance=false --sbom=false --tag $DOCKER_REPOSITORY:$npm_package_version --tag $DOCKER_REPOSITORY:latest --push ."
  }
}
```

`docker:build` 为本机构建镜像；`docker:push` 构建 `linux/amd64` 镜像，并推送到 `DOCKER_REPOSITORY` 指定的镜像仓库，标签为项目的版本号和 `latest`：

```bash
docker login registry.example.com
DOCKER_REPOSITORY=registry.example.com/team/shop npm run docker:push
```

凡是构建待推送镜像的命令，**都应保留 `--provenance=false --sbom=false`**，包括为其他项目或 CI 流水线编写的命令。`docker buildx build` 默认会为镜像附加来源证明（provenance attestation），此时标签指向的是一个索引，其中多出一个 `unknown/unknown` 条目。部分镜像仓库（例如 GitLab 的镜像仓库）会将这样的标签显示为“无效标签”。先构建、之后再用 `docker push` 推送的镜像同样带有该证明，因此这两个参数应加在构建命令上。

多平台镜像必然是一个索引。请使用 Docker 格式，而不是 OCI 格式，因为部分镜像仓库同样会将 OCI 格式的索引显示为无效：

```bash
docker buildx build --platform linux/amd64,linux/arm64 --provenance=false --sbom=false \
  --tag registry.example.com/team/shop:1.2.0 --output type=image,push=true,oci-mediatypes=false .
```

`docker buildx imagetools inspect registry.example.com/team/shop:1.2.0` 可以查看推送的结果：其中应只有镜像的各个平台，没有 `unknown/unknown` 条目。
