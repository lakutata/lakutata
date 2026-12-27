# Lakutata 辅助函数

`lakutata/utils`（`@lakutata/utils` 包）导出框架及其应用共用的辅助工具：字符串、对象、数组和集合、哈希、校验和与编码、UUID、版本号和数据格式（JSON5、YAML、TOML、XML 等）、压缩、IP 地址、glob、统计，以及 `Time`（见[时间（Time）](Time.md)）。这些工具是没有依赖的普通函数和类，在需要的地方直接导入即可；无论是否在应用中，都无需注册。每个函数在 lakutata 支持的所有运行时上都可用。更多细节以及各函数抛出的错误见 `@lakutata/utils` 的 README 和各函数的类型声明。

```typescript
import {Application, Component, Time} from 'lakutata'
import {objectHash, randomString, templating, UUID} from 'lakutata/utils'

class Invitations extends Component {
    public invite(email: string): { id: string, code: string, key: string, message: string } {
        const expires: Time = new Time().timezone('Europe/Paris').add(7, 'days').endOf('day')
        return {
            id: UUID.v4(),
            code: randomString(6, 'numeric'),
            //同一个邀请总是得到同一个键
            key: objectHash({email: email}),
            message: templating('Your invitation to {app} expires on {date}', {app: 'Lakutata', date: expires.format('LL')})
        }
    }
}

Application
    .run(() => ({
        id: 'utils.app',
        name: 'Utils',
        components: {
            invitations: {class: Invitations}
        }
    }))
    .onLaunched(async (app: Application): Promise<void> => {
        const invitations: Invitations = await app.getObject<Invitations>('invitations')
        console.log(invitations.invite('ada@example.com'))
    })
```

## 1. 字符串

| 函数 | 作用 |
|---|---|
| `camelCase(text)` | 将任意命名风格的字符串转为 camelCase |
| `noCase(text, options?)` | 将任意命名风格的字符串转为以空格分隔的小写单词 |
| `templating(template, data, options?)` | 填充 `{key}` 占位符，`{{key}}` 占位符会做 HTML 转义；缺少值时抛出 `MissingValueError`，除非设置 `ignoreMissing` |
| `randomString(length?, charset?)` | 随机字符串，字符集可以是具名字符集（`'alphanumeric'`、`'alphabetic'`、`'numeric'`、`'hex'`、`'binary'`、`'octal'`）或自定义字符集 |
| `nonceString()` | 由 32 个字母和数字组成的随机字符串 |
| `escapeHTML(text)` | 转义 `&`、`<`、`>`、`"` 和 `'`，用于元素内容或带引号的属性值 |
| `escapeRegExp(text)` | 转义文本，使由其构造的正则表达式按字面匹配该文本，与 `RegExp.escape` 一致 |
| `stringWidth(text)` | 文本在终端中占的列数：宽字符和 emoji 占两列，组合字符和 ANSI 转义序列不占列 |
| `wrapAnsi(text, columns, options?)` | 按列数折行，ANSI 样式和超链接延续到下一行（`hard`、`wordWrap`、`trim`） |
| `sliceAnsi(text, start, end?)` | 文本中两列之间的部分，保留样式 |
| `styleText(format, text, options?)` | 与 Node.js 的 `util.styleText` 一样为终端文本加样式（修饰、颜色、十六进制颜色）；输出流不支持颜色时返回原文 |
| `convertColor(input, format)` | 将 CSS 颜色、数字或通道值转为另一种形式：CSS 字符串（`'hex'`、`'rgb'`、`'rgba'`、`'hsl'`）、数字、通道值（`'{rgb}'`、`'[rgba]'` 等）或终端的转义序列（`'ansi-16'`、`'ansi-256'`、`'ansi-16m'`）；输入不是颜色时返回 `null` |

## 2. 对象、数组和集合

| 函数 | 作用 |
|---|---|
| `ObjectPath.get()`、`.set()`、`.has()` | 按路径（`'a.b[0].c'`）读取、设置和检查嵌套属性 |
| `cloneDeep(value)` | 深拷贝，保留类、集合和循环引用 |
| `objectHash(value, options?)` | 按内容计算值的哈希，与键的顺序无关 |
| `deepMatch(subset, value)` | 值是否包含一个子集：子集的每个字段在值中都有匹配的值，逐层比较 |
| `sortArray(array, ...options)` | 原地排序数组，按元素本身或其属性排序（`by`、`order`、`customOrders`、`computed`） |
| `sortKeys(object, options?)` | 返回按比较函数排序键的普通对象副本（`deep`、`compare`） |
| `sortObject(object, options?)` | 返回按字母顺序排序键的普通对象副本（`deep`、`order: 'asc' \| 'desc'`） |
| `uniqueArray(array)` | 去除重复元素后的数组 |
| `mergeArray`、`mergeSet`、`mergeMap` | 将两个数组、集合或 Map 合并为一个新实例 |
| `arrayToSet`、`setToArray`、`objectToMap` | 集合类型之间的转换 |
| `getObjectPropertyPaths`、`getObjectNestingDepth`、`isEmptyObject` | 对象叶子值的路径、嵌套深度、是否没有自有属性 |
| `objectConstructor`、`objectPrototype`、`objectParentConstructor(s)`、`isSubclassOf` | 类及其祖先 |
| `Statistics` | 数值的均值、分位数、偏差、回归、分布和随机抽样 |
| `BloomFilter` | 紧凑的集合，判断一个元素是否可能加入过：加入过的元素一定答“是”，没加入过的元素有一定概率（创建时设定的误判率）也答“是”（误判率 1% 时每个元素约 1.2 字节）；不能删除元素 |
| `CuckooFilter` | 同类的紧凑集合，还能删除元素（`delete()`）；至少能装下设定的容量，装满后 `add()` 返回 `false` |

```typescript
import {camelCase, noCase, ObjectPath, sortArray, sortObject, templating, uniqueArray} from 'lakutata/utils'

console.log(camelCase('user_id'), '|', noCase('XMLHttpRequest'))
//userId | xml http request

const config: Record<string, any> = {db: {hosts: [{name: 'primary', port: 5432}]}}
console.log(ObjectPath.get<number>(config, 'db.hosts[0].port'))
//5432

//{{name}} 会转义 HTML，{name} 不会
console.log(templating('<p>Hello {{name}}</p>', {name: '<b>Ada</b>'}))
//<p>Hello &lt;b&gt;Ada&lt;/b&gt;</p>

type Person = { name: string, age: number }
const people: Person[] = [{name: 'Bob', age: 30}, {name: 'Ada', age: 30}, {name: 'Cy', age: 20}]
//原地排序：年龄大的在前，年龄相同时按名字排序
sortArray(people, {by: ['age', 'name'], order: ['desc', 'asc']})
console.log(people.map((person: Person): string => person.name))
//['Ada', 'Bob', 'Cy']

console.log(uniqueArray([3, 1, 3, 2]), Object.keys(sortObject({b: 1, a: 2})))
//[3, 1, 2] ['a', 'b']
```

```typescript
import {convertColor, deepMatch, escapeHTML, stringWidth, wrapAnsi} from 'lakutata/utils'

console.log(escapeHTML('<b>Tom & Jerry</b>'))
//&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;
//中日韩文字占两列
console.log(stringWidth('古池や'), JSON.stringify(wrapAnsi('The quick brown fox', 10)))
//6 "The quick\nbrown fox"
console.log(convertColor('rebeccapurple', 'hex'), convertColor('#f80', '{rgb}'))
//#663399 {r: 255, g: 136, b: 0}
console.log(deepMatch({customer: {country: 'GB'}}, {id: 7, customer: {name: 'Ada', country: 'GB'}}))
//true
```

```typescript
import {BloomFilter, CuckooFilter} from 'lakutata/utils'

//一百万个网址、误判率 1% 时约占 1.2 MB，与网址长短无关
const crawled: BloomFilter = new BloomFilter({capacity: 1000000, errorRate: 0.01})
crawled.add('https://example.com/')
console.log(crawled.has('https://example.com/'), crawled.has('https://example.com/new'))
//true false
const online: CuckooFilter = new CuckooFilter({capacity: 10000})
online.add('user-7')
console.log(online.has('user-7'), online.delete('user-7'), online.has('user-7'))
//true true false
//两者都能保存为字节，再读回来
console.log(BloomFilter.fromBytes(crawled.toBytes()).has('https://example.com/'))
//true
```

## 3. 哈希、校验和、编码和标识符

| 函数 | 作用 |
|---|---|
| `md5(text)`、`sha1(text)`、`sha256(text)` | 字符串的摘要，返回 `Buffer`（用于校验和；密码和秘密请见[安全](Security.md)） |
| `crc32(data, initial?)`、`crc32c(data, initial?)` | CRC-32 校验和（zlib、gzip、ZIP、PNG 使用）和 CRC-32C 校验和（iSCSI、ext4、Kafka 使用），可以分段计算 |
| `xxHash32(data, seed?)`、`xxHash64(data, seed?)` | 快速的非加密哈希，用于缓存键、分片和校验和 |
| `MessagePack` | 在值与 MessagePack 字节或字符串之间序列化和反序列化 |
| `UUID` | 生成（`v1`、`v3`、`v4`、`v5`、`v6`、`v7`）、校验、解析和格式化 UUID；第 7 版 UUID 按生成时间排序，适合用作数据库主键 |
| `URLBuilder` | 将任意协议的 URL 解析为各个属性，或由属性构建 URL |
| `hexToUnsigned`、`unsignedToHex(value, bits = 32)` | 十六进制与无符号整数（8 到 128 位）互转 |
| `hexToSigned`、`signedToHex(value, bits = 32)` | 十六进制与有符号整数（补码）互转 |
| `hexToIEEE754`、`ieee754ToHex` | 十六进制与 IEEE 754 浮点数互转 |
| `IP`、`IPv4`、`IPv6` | 校验、转换和比较 IP 地址和 CIDR 网段 |

```typescript
import {crc32, hexToSigned, md5, objectHash, sha256, signedToHex, UUID, xxHash64} from 'lakutata/utils'

console.log(sha256('hello').toString('hex').slice(0, 16), md5('hello').length)
//2cf24dba5fb0a30e 16
//深度相等的值得到相同的哈希，与键的顺序无关
console.log(objectHash({a: 1, b: 2}) === objectHash({b: 2, a: 1}))
//true
console.log(signedToHex(-2, 16), hexToSigned('FFFE'))
//FFFE -2
console.log(UUID.validate(UUID.v4()))
//true
console.log(crc32('123456789').toString(16), xxHash64('abc').toString(16))
//cbf43926 44bc2cf5ad770999
//先后生成的第 7 版 UUID 依次递增
const first: string = UUID.v7()
console.log(first < UUID.v7())
//true
```

## 4. 版本号和数据格式

| 函数 | 作用 |
|---|---|
| `SemVer` | 按 npm 的 semver 规则解析、校验、比较和排序语义化版本号，并判断版本是否满足范围（`satisfies`、`maxSatisfying`、`minSatisfying`） |
| `JSON5` | JSON5 的 `parse` 和 `stringify`：注释、不加引号的键、单引号、尾随逗号、十六进制数字 |
| `JSONC` | 带注释和尾随逗号的 JSON 的 `parse`，即 `tsconfig.json` 的写法 |
| `JSONL` | JSON Lines 的 `parse` 和 `stringify`，以及 `parser()`，用于分块到达的文本（来自套接字或子进程） |
| `parseEnv(content)` | 按 Node.js 的规则解析 `.env` 文件中的变量；不修改 `process.env` |
| `YAML` | YAML 1.2（核心 schema）的 `parse`、`parseAll` 和 `stringify`，支持锚点、别名和合并键（`<<`）；文本含多个文档时，`parse` 返回数组，`parseAll` 总是返回数组 |
| `TOML` | TOML 1.1 的 `parse` 和 `stringify`；日期和时间是 `TOMLDateTime` 值，保留时区偏移和小数秒的每一位；传入 `{bigint: true}` 时，超出安全整数范围的整数解析为 `bigint`（否则报错） |
| `XML` | XML 1.0 的 `parse` 和 `stringify`：`parse` 解析为紧凑对象（`{item: {'@id': '7', '#text': 'Book'}}`），传入 `{compact: false}` 时解析为按文档顺序排列的节点树，`stringify` 可写出这两种结构；文档必须格式良好，内部实体会展开，外部实体一律不读取 |

```typescript
import {JSON5, JSONC, JSONL, type JSONLParser, parseEnv, SemVer} from 'lakutata/utils'

console.log(SemVer.satisfies('1.4.0', '^1.2.0'), SemVer.maxSatisfying(['1.2.3', '1.3.0', '2.0.0'], '~1.2 || ~1.3'))
//true 1.3.0
console.log(SemVer.sort(['1.10.0', '1.2.0', '1.2.0-rc.1']))
//['1.2.0-rc.1', '1.2.0', '1.10.0']
console.log(JSON5.parse("{port: 8080, hosts: ['a', 'b',], /* local */ debug: false}"))
//{port: 8080, hosts: ['a', 'b'], debug: false}
console.log(JSONC.parse('{"compilerOptions": {"strict": true,}} //tsconfig.json').compilerOptions.strict)
//true
//每次 push 返回该分块补全的各行的值
const parser: JSONLParser = JSONL.parser()
console.log(parser.push('{"id":1}\n{"id"'), parser.push(':2}\n'), parser.end())
//[{id: 1}] [{id: 2}] []
console.log(parseEnv('PORT=8080\nGREETING="Hello\\nWorld" # two lines\n'))
//{GREETING: 'Hello\nWorld', PORT: '8080'}
```

在所有运行时上，`YAML`、`TOML` 和 `XML` 的解析和生成结果都与 `Bun.YAML`、`Bun.TOML` 和 `Bun.XML` 相同。

```typescript
import {TOML, type TOMLDateTime, XML, YAML} from 'lakutata/utils'

const compose: any = YAML.parse(`
x-defaults: &defaults
  restart: always
services:
  web:
    <<: *defaults
    ports: ["8080:80"]
`)
console.log(compose.services.web)
//{restart: 'always', ports: ['8080:80']}
console.log(YAML.stringify({name: 'app', replicas: 2}, null, 2))
//name: app
//replicas: 2
const cargo: any = TOML.parse('[package]\nname = "app"\nreleased = 2024-05-01')
const released: TOMLDateTime = cargo.package.released
console.log(cargo.package.name, released.kind, released.toString())
//app local-date 2024-05-01
console.log(XML.parse('<item id="7">Book</item>'))
//{item: {'@id': '7', '#text': 'Book'}}
console.log(XML.stringify({item: {'@id': 7, '#text': 'Book'}}))
//<item id="7">Book</item>
```

## 5. 压缩

| 函数 | 作用 |
|---|---|
| `zstdCompress(data, options?)`、`zstdDecompress(data)` | 用 Zstandard 将数据压缩为一个帧，任何 zstd 解码器都能读取（`level` 默认为 3；`checksum` 默认开启）；解压 zstd 数据并校验其校验和 |
| `zstdCompressSync(data, options?)`、`zstdDecompressSync(data)` | 同上，同步执行 |

```typescript
import {zstdCompress, zstdDecompress} from 'lakutata/utils'

const text: string = 'All work and no play makes Jack a dull boy. '.repeat(100)
const compressed: Buffer = await zstdCompress(text)
console.log(compressed.length < text.length, (await zstdDecompress(compressed)).toString() === text)
//true true
```

## 6. 异步、进程和文件

| 函数 | 作用 |
|---|---|
| `delay(ms)` | 等待指定的毫秒数 |
| `gracefulExit` | 执行完清理函数后退出进程 |
| `pathExists(path)`、`isPath(text)` | 文件或目录是否存在；字符串是否具有路径的形式 |
| `which(command, options?)` | 在 `PATH` 的目录中查找程序，返回其路径（Windows 上依次尝试 `PATHEXT` 中的扩展名），找不到时返回 `null` |
| `Glob(patterns, options?)`、`GlobSync`、`isGlobString` | 匹配 glob 模式的文件；字符串是否是 glob 模式 |
| `isPromise`、`isPromiseLike`、`isAbortError` | 值是否是 Promise 或 thenable；错误是否是 Node.js 的中止错误 |
| `isSymbol`、`isNativeFunction`、`isHTML`、`isXML` | 类型判断 |
| `As<T>(value)`、`DevNull(...args)` | 仅供类型检查的类型转换；忽略所有参数的函数 |

```typescript
import {delay, Glob, pathExists, Statistics} from 'lakutata/utils'

if (await pathExists('./src')) {
    const sources: string[] = await Glob('src/**/*.ts')
    console.log(`${sources.length} TypeScript files`)
}
await delay(100)
const latencies: number[] = [12, 15, 11, 90, 14, 13]
console.log(Statistics.median(latencies), Statistics.quantile(latencies, 0.9))
//13.5 90
```

类型判断函数（`is…`）不会抛出异常，而是返回 `false`；其他函数抛出标准的 JavaScript 错误（`RangeError`、`TypeError`，解析器遇到无法读取的文本时抛出 `SyntaxError`），`templating()` 还会抛出 `MissingValueError`。
