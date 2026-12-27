# @lakutata/utils

[English](README.md) | 中文

Lakutata 框架的工具集。`Time` 是带 IANA 时区的日期时间，提供类似 moment 的 API（格式化、跨越夏令时切换的日历运算、比较）。辅助函数由框架及其应用共用，涵盖字符串和终端文本、对象、数组和集合、哈希、校验和与编码、UUID、版本号和数据格式（SemVer、JSON5、JSONC、JSON Lines、YAML、TOML、XML、`.env` 文件）、Zstandard 压缩、IP 地址、glob 和统计。这些辅助函数是普通的函数和类，无论是否在应用中，都可以在任何地方使用，并且在 lakutata 支持的所有运行时上都可用。`lakutata` 包通过 `lakutata/utils` 重新导出这些工具，`lakutata` 本身也导出 `Time`。

## 安装

```shell
npm install lakutata
```

本包没有可选依赖，所有功能都基于 Node.js（`>=18.10.0`）及其 `Intl` 时区数据实现。

## 用法

### 在应用中使用辅助函数

在需要的地方直接导入辅助函数即可，无需注册。

```typescript
import {Application, Component, Time} from 'lakutata'
import {objectHash, randomString, templating, UUID} from 'lakutata/utils'

class Invitations extends Component {
    public invite(email: string): {id: string, code: string, key: string, message: string, expires: string} {
        const expires: Time = new Time().timezone('Europe/Paris').add(7, 'days').endOf('day')
        return {
            id: UUID.v4(),
            code: randomString(6, 'numeric'),
            //同一个邀请总是得到同一个键
            key: objectHash({email: email}),
            message: templating('Your invitation to {app} expires on {date}', {app: 'Lakutata', date: expires.format('LL')}),
            expires: expires.format()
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
        const invitations: Invitations = await app.getObject('invitations')
        console.log(invitations.invite('ada@example.com'))
    })
```

### 字符串、对象和集合

```typescript
import {camelCase, mergeMap, noCase, ObjectPath, sortArray, sortObject, templating, uniqueArray} from 'lakutata/utils'

console.log(camelCase('user_id'), '|', noCase('XMLHttpRequest'))
//userId | xml http request

const config: Record<string, any> = {db: {hosts: [{name: 'primary', port: 5432}]}}
console.log(ObjectPath.get<number>(config, 'db.hosts[0].port'))
//5432
//{{name}} 会转义 HTML，{name} 不会
console.log(templating('<p>Hello {{name}}</p>', {name: '<b>Ada</b>'}))
//<p>Hello &lt;b&gt;Ada&lt;/b&gt;</p>

type Person = {name: string, age: number}
const people: Person[] = [{name: 'Bob', age: 30}, {name: 'Ada', age: 30}, {name: 'Cy', age: 20}]
//原地排序：年龄大的在前，年龄相同时按名字排序
sortArray(people, {by: ['age', 'name'], order: ['desc', 'asc']})
console.log(people.map((person: Person): string => person.name))
//['Ada', 'Bob', 'Cy']
console.log(uniqueArray([3, 1, 3, 2]), Object.keys(sortObject({b: 1, a: 2})))
//[3, 1, 2] ['a', 'b']
console.log([...mergeMap(new Map([['a', 1]]), new Map([['a', 2], ['b', 3]]))])
//[['a', 2], ['b', 3]]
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

### HTML、正则表达式、终端和颜色

```typescript
import {convertColor, deepMatch, escapeHTML, escapeRegExp, sliceAnsi, stringWidth, styleText, wrapAnsi} from 'lakutata/utils'

console.log(escapeHTML('<b>Tom & Jerry</b>'))
//&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;
console.log(new RegExp(`^${escapeRegExp('$5.00 (tax)')}$`).test('$5.00 (tax)'))
//true
//中日韩文字占两列，转义序列不占列
console.log(stringWidth('古池や'), stringWidth(styleText('red', 'error', {validateStream: false})))
//6 5
console.log(JSON.stringify(wrapAnsi('The quick brown fox', 10)), sliceAnsi('hello world', 6))
//"The quick\nbrown fox" world
console.log(convertColor('rebeccapurple', 'hex'), convertColor('hsl(120 100% 25%)', 'rgb'))
//#663399 rgb(0, 128, 0)
console.log(deepMatch({customer: {country: 'GB'}}, {id: 7, customer: {name: 'Ada', country: 'GB'}}))
//true
```

### 哈希、校验和、编码和标识符

```typescript
import {crc32, md5, MessagePack, objectHash, sha256, signedToHex, hexToSigned, UUID, xxHash64} from 'lakutata/utils'

console.log(sha256('hello').toString('hex').slice(0, 16), md5('hello').length)
//2cf24dba5fb0a30e 16
//深度相等的值得到相同的哈希，与键的顺序无关
console.log(objectHash({a: 1, b: 2}) === objectHash({b: 2, a: 1}))
//true
const packed: string = MessagePack.stringify({id: 1, at: new Date(0)})
console.log(MessagePack.parse(packed))
//{id: 1, at: 1970-01-01T00:00:00.000Z}
console.log(signedToHex(-2, 16), hexToSigned('FFFE'))
//FFFE -2
const DNS: string = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
console.log(UUID.validate(UUID.v4()), UUID.v5('example.com', DNS))
//true cfbff0d1-9375-5685-968c-48ce8b15ae17
//第 7 版 UUID 按生成时间排序
const first: string = UUID.v7()
console.log(first < UUID.v7())
//true
//长输入的校验和可以分段计算
console.log(crc32('6789', crc32('12345')).toString(16), xxHash64('abc').toString(16))
//cbf43926 44bc2cf5ad770999
```

### 版本号和数据格式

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
//分块到达的 JSON Lines 文本：每次 push 返回该分块补全的各行的值
const parser: JSONLParser = JSONL.parser()
console.log(parser.push('{"id":1}\n{"id"'), parser.push(':2}\n'), parser.end())
//[{id: 1}] [{id: 2}] []
console.log(parseEnv('PORT=8080\nGREETING="Hello\\nWorld" # two lines\n'))
//{GREETING: 'Hello\nWorld', PORT: '8080'}
```

```typescript
import {TOML, type TOMLDateTime, XML, YAML} from 'lakutata/utils'

//YAML 1.2：锚点、别名和合并键
console.log(YAML.parse('defaults: &d {restart: always}\nweb: {<<: *d, port: 80}').web)
//{restart: 'always', port: 80}
console.log(YAML.stringify({name: 'app', replicas: 2}, null, 2))
//name: app
//replicas: 2
//TOML 1.1：日期和时间是 TOMLDateTime 值
const released: TOMLDateTime = TOML.parse('released = 1979-05-27T00:32:00-07:00').released
console.log(released.kind, released.offset, released.toDate().toISOString())
//offset-date-time -07:00 1979-05-27T07:32:00.000Z
console.log(TOML.stringify({package: {name: 'app', version: '1.0.0'}}))
//[package]
//name = "app"
//version = "1.0.0"
//XML 1.0：紧凑对象或节点树
console.log(XML.parse('<item id="7">Book</item>'), XML.parse('<p>a<b>x</b></p>', {compact: false}).children)
//{item: {'@id': '7', '#text': 'Book'}} ['a', {name: 'b', attributes: {}, children: ['x']}]
console.log(XML.stringify({item: {'@id': 7, '#text': 'Book'}}))
//<item id="7">Book</item>
```

### 压缩

```typescript
import {zstdCompress, zstdDecompress} from 'lakutata/utils'

const text: string = 'All work and no play makes Jack a dull boy. '.repeat(100)
const compressed: Buffer = await zstdCompress(text, {level: 19})
console.log(compressed.length < text.length, (await zstdDecompress(compressed)).toString() === text)
//true true
```

### 文件、程序、异步和统计

```typescript
import {delay, Glob, pathExists, Statistics, which} from 'lakutata/utils'

if (await pathExists('./src')) {
    const sources: string[] = await Glob('src/**/*.ts')
    console.log(`${sources.length} TypeScript files`)
}
console.log(which('git') ?? 'git is not installed')
await delay(100)
const latencies: number[] = [12, 15, 11, 90, 14, 13]
console.log(Statistics.median(latencies), Statistics.quantile(latencies, 0.9))
//13.5 90
```

### 时间（Time）

`Time` 是某个时区中的一个时刻：`new Time()` 为默认时区（`TZ` 环境变量，否则为系统时区）的当前时间，`timezone(name)` 返回同一时刻在另一个时区的时间。`Time` 的方法从不修改实例本身，设置方法和运算都返回新的 `Time`。

#### 时区

```typescript
import {Time} from 'lakutata'

//带偏移（或 Z）的 ISO 8601 字符串表示确切的时刻；不带偏移时，按默认时区读取
const meeting: Time = new Time('2024-03-09T15:00:00Z')
console.log(meeting.timezone('Asia/Shanghai').format(), meeting.timezone('America/New_York').format())
//2024-03-09T23:00:00+08:00 2024-03-09T10:00:00-05:00
const paris: Time = meeting.timezone('Europe/Paris')
console.log(paris.timezone(), paris.utcOffset(), paris.hours())
//Europe/Paris 60 16
//按该时区的本地时间设置各字段
console.log(paris.hours(9).minutes(30).format())
//2024-03-09T09:30:00+01:00
console.log(Time.timezones().includes('Asia/Kolkata'))
//true
```

对于不带偏移的字符串和本地时间字段数组，构造函数按默认时区读取，比较方法和 `diff()` 则按实例的时区读取（`paris.isSame('2024-03-09', 'day')` 比较的是巴黎的这一天）。对于运行时无法识别的时区，`timezone()` 会抛出 `RangeError`；`timezone('')` 返回默认时区的时间。从 `Date` 继承的方法（`getHours()`、`setHours()`……）使用进程的时区，且其中的设置方法会修改实例本身，因此请改用 `Time` 的方法。

#### 格式

`format()` 使用 moment 的格式符（英文）；方括号中的文字原样输出。

```typescript
import {Time} from 'lakutata'

const time: Time = new Time('2024-03-09T15:04:05.123Z').timezone('America/New_York')
console.log(time.format())
//2024-03-09T10:04:05-05:00
console.log(time.format('YYYY-MM-DD HH:mm:ss.SSS Z'))
//2024-03-09 10:04:05.123 -05:00
console.log(time.format('dddd, MMMM Do YYYY [at] h:mm A z'))
//Saturday, March 9th 2024 at 10:04 AM EST
console.log(time.format('LLLL'), '|', time.format('X'))
//Saturday, March 9, 2024 10:04 AM | 1709996645
console.log(time.toObject())
//{years: 2024, months: 2, date: 9, hours: 10, minutes: 4, seconds: 5, milliseconds: 123}
```

#### 运算和比较

```typescript
import {Time} from 'lakutata'

const start: Time = new Time('2024-03-09T12:00:00Z').timezone('America/New_York')
//跨越夏令时切换时，按天加减保持本地时间不变，按小时加减则移动时刻
console.log(start.add(1, 'day').format(), start.add(24, 'hours').format())
//2024-03-10T07:00:00-04:00 2024-03-10T08:00:00-04:00
//目标月份没有这一天时，取该月的最后一天
console.log(new Time('2024-01-31T12:00:00Z').timezone('UTC').add(1, 'month').format('YYYY-MM-DD'))
//2024-02-29
console.log(start.startOf('week').format(), start.endOf('month').format('YYYY-MM-DD HH:mm:ss.SSS'))
//2024-03-03T00:00:00-05:00 2024-03-31 23:59:59.999
console.log(start.add(1, 'day').diff(start, 'days'), start.add(1, 'day').diff(start, 'hours'))
//1 23
console.log(start.isSame('2024-03-09T23:00:00-05:00', 'day'), start.isBefore('2024-03-10T00:00:00-05:00'))
//true true
console.log(start.isBetween('2024-03-01', '2024-03-31', null, '[]'), Time.max(start, start.add(1, 'h')).format())
//true 2024-03-09T08:00:00-05:00
```

- `add()` 和 `subtract()` 对年、季度、月、周、日按本地时间移动（小数会四舍五入，例如 `1.5` 天即 2 天），对时、分、秒、毫秒按时刻移动。
- 夏令时切换时跳过的本地时间（时钟从 02:00 跳到 03:00 时的 02:30），会向后顺延跳过的时长（变为 03:30），无论该时间是从哪个时间算出的。出现两次的时间（时钟回拨时）尽量保持计算起点的偏移，否则取较早的一个。
- `diff()` 计算 `this - other`，结果向零截断，第三个参数为 `true` 时不截断；月按日历月计算，天按本地时间的天数计算。
- 无效的时间（数组中的字段超出范围）不会抛出异常，其 `format()` 返回 `'Invalid date'`，`Time.max()` 和 `Time.min()` 会忽略该时间。

## API

以下各项均由 `lakutata/utils` 和 `@lakutata/utils` 导出，`Time` 也由 `lakutata` 导出。类型声明中的每一项都附有说明和示例。

### 时间（Time）

| 导出 | 说明 |
|---|---|
| `Time` | 某个时区中的日期时间：`timezone`，各字段的读取和设置方法（`year`、`month`、`date`、`hours`、`weekday`、`isoWeeks`……），`get`/`set`、`add`/`subtract`、`startOf`/`endOf`、`format`、`diff`、`isBefore`/`isSame`/`isAfter`/`isBetween`、`toObject`、`clone`；静态方法 `timezones`、`max`、`min` |
| `TimeInput` | `new Time()` 和比较方法接受的值：`Time`、`Date`、毫秒数、日期字符串、本地时间字段 |
| `TimeObject` | `toObject()` 返回的本地时间字段 |
| `UnitOfTime` | `Time` 各方法使用的单位（`'day'`、`'days'`、`'d'`……） |

### 字符串

| 导出 | 说明 |
|---|---|
| `camelCase` | 将任意命名风格的字符串转为 camelCase |
| `noCase`、`NoCaseOptions`、`SplitOptions` | 将任意命名风格的字符串转为以空格分隔的小写单词 |
| `templating`、`TemplatingOptions`、`MissingValueError` | 填充模板中的 `{key}` 和 `{{key}}`（会做 HTML 转义）占位符 |
| `randomString` | 指定长度的随机字符串，字符取自预设或自定义的字符集 |
| `nonceString` | 由 32 个字母和数字组成的随机字符串 |
| `escapeHTML` | 转义 `&`、`<`、`>`、`"` 和 `'`，用于元素内容或带引号的属性值 |
| `escapeRegExp` | 转义文本，使由其构造的正则表达式按字面匹配该文本，与 `RegExp.escape` 一致 |

### 终端文本和颜色

| 导出 | 说明 |
|---|---|
| `stringWidth` | 文本在终端中占的列数（宽字符和 emoji 占两列，组合字符和 ANSI 转义序列不占列） |
| `wrapAnsi`、`WrapAnsiOptions` | 按列数折行，ANSI 样式和超链接延续到下一行 |
| `sliceAnsi` | 文本中两列之间的部分，保留样式 |
| `styleText`、`StyleTextFormat`、`StyleTextOptions` | 与 Node.js 的 `util.styleText` 一样为终端文本加样式，也接受十六进制颜色；输出流不支持颜色时返回原文 |
| `convertColor`、`ColorInput`、`ColorObject`、`ColorArray`、`ColorFormat`、`ColorFormatOutput` | 将 CSS 颜色、数字或通道值转为 CSS 字符串、数字、通道值或终端的转义序列 |

### 对象和类

| 导出 | 说明 |
|---|---|
| `As` | 将值转换为某个类型，仅供类型检查 |
| `cloneDeep` | 深拷贝一个值，保留类、集合和循环引用 |
| `ObjectPath` | 按路径（`'a.b[0].c'`）读取、设置和检查嵌套属性；拒绝经过原型的路径 |
| `getObjectPropertyPaths` | 列出对象中叶子值的路径 |
| `getObjectNestingDepth` | 计算对象的嵌套深度 |
| `isEmptyObject` | 值是否为空：`null`、`undefined`、空的 `Map` 或 `Set`、没有自有属性的对象 |
| `objectHash`、`ObjectHashOptions` | 按内容计算值的哈希，与键的顺序无关 |
| `deepMatch` | 值是否包含一个子集：子集的每个字段在值中都有匹配的值，逐层比较 |
| `sortKeys`、`SortKeysOptions` | 复制一个普通对象，并按比较函数给键排序 |
| `sortObject`、`SortObjectOptions` | 复制一个普通对象，并按字母顺序排列键 |
| `objectToMap` | 将对象转为由其属性组成的 Map |
| `objectConstructor` | 对象的类 |
| `objectPrototype` | 类的原型 |
| `objectParentConstructor`、`objectParentConstructors` | 类的父类，以及其所有祖先 |
| `isSubclassOf` | 一个类是否继承自另一个类 |

### 数组和集合

| 导出 | 说明 |
|---|---|
| `sortArray`、`SortArrayOptions` | 原地排序数组，按元素本身或其属性排序 |
| `uniqueArray` | 去除数组中的重复元素 |
| `mergeArray`、`mergeSet`、`mergeMap` | 将两个数组、集合或 Map 合并为一个新实例 |
| `arrayToSet`、`setToArray` | 数组和集合之间的转换 |
| `convertArrayLikeToIterable`、`convertArrayLikeToStream` | 以迭代或流的方式读取字符串、Buffer 或类型化数组中的元素 |
| `Statistics`、`LinearRegression` | 数值的均值、分位数、偏差、回归、分布和随机抽样 |
| `BloomFilter`、`BloomFilterOptions` | 布隆过滤器：紧凑的集合，判断一个元素是否可能加入过，误判率在创建时设定 |
| `CuckooFilter`、`CuckooFilterOptions` | 布谷鸟过滤器：同类的紧凑集合，还能删除元素；装满后 `add()` 返回 `false` |

### 异步、进程和文件

| 导出 | 说明 |
|---|---|
| `delay` | 等待指定的毫秒数 |
| `gracefulExit` | 执行完清理函数后退出进程 |
| `DevNull` | 接受任意参数并忽略这些参数 |
| `isPromise`、`isPromiseLike` | 值是否为真正的 Promise，或任意 thenable |
| `isAbortError` | 错误是否为中止错误：名为 `AbortError`（`AbortController.abort()`、`fetch`），或者错误码为 `ABORT_ERR`（Node.js） |
| `pathExists` | 文件或目录是否存在 |
| `isPath` | 字符串是否具有文件系统路径的形式 |
| `Glob`、`GlobSync`、`GlobOptions` | 列出匹配 glob 模式的文件 |
| `isGlobString` | 字符串是否为 glob 模式 |
| `which`、`WhichOptions` | 在 `PATH` 的目录中查找程序，返回其路径（Windows 上依次尝试 `PATHEXT` 中的扩展名），找不到时返回 `null` |

### 编码、哈希和标识符

| 导出 | 说明 |
|---|---|
| `md5`、`sha1`、`sha256` | 字符串的摘要，返回 `Buffer` |
| `crc32`、`crc32c`、`ChecksumInput` | 字符串或字节的 CRC-32（zlib、gzip、ZIP、PNG 使用）和 CRC-32C（iSCSI、ext4、Kafka 使用）校验和，可以分段计算 |
| `xxHash32`、`xxHash64` | 32 位和 64 位的 xxHash：快速的非加密哈希，用于缓存键、分片和校验和 |
| `MessagePack` | 在值与 MessagePack 字节或字符串之间序列化和反序列化（`Map` 解码为对象，`Set` 解码为数组） |
| `UUID`、`UUIDTypes`、`UUIDVersion1Options`、`UUIDVersion4Options`、`UUIDVersion6Options`、`UUIDVersion7Options` | 生成（v1、v3、v4、v5、v6、v7）、校验、解析和格式化 UUID |
| `URLBuilder`、`URLAttributes` | 将任意协议的 URL 解析为各个属性，或由属性构建 URL |
| `hexToUnsigned`、`unsignedToHex` | 十六进制与无符号整数互转 |
| `hexToSigned`、`signedToHex` | 十六进制与有符号整数（补码）互转 |
| `hexToIEEE754`、`ieee754ToHex` | 十六进制与 IEEE 754 浮点数互转 |
| `IP`、`IPv4`、`IPv6`、`IPBinHex`、`IPv4Subnet`、`IPv6Subnet`、`IPv6Result` | 校验、转换和比较 IP 地址和 CIDR 网段 |

### 版本号、数据格式和压缩

| 导出 | 说明 |
|---|---|
| `SemVer`、`SemVerParts`、`SemVerRangeOptions` | 按 semver 的规则解析、校验、比较和排序语义化版本号，并判断版本是否满足范围 |
| `JSON5` | 解析和写出 JSON5（注释、不加引号的键、单引号、尾随逗号、十六进制数字） |
| `JSONC` | 解析带注释和尾随逗号的 JSON（`tsconfig.json`） |
| `JSONL`、`JSONLParser` | 解析和写出 JSON Lines，也可以在分块到达时逐块解析 |
| `parseEnv` | 按 Node.js 的规则解析 `.env` 文件中的变量 |
| `YAML` | 解析和写出 YAML 1.2（核心 schema、锚点、别名和合并键），结果与 `Bun.YAML` 相同 |
| `TOML`、`TOMLDateTime`、`TOMLDateTimeKind`、`TOMLParseOptions` | 解析和写出 TOML 1.1，结果与 `Bun.TOML` 相同；日期和时间保留时区偏移和小数秒的每一位 |
| `XML`、`XMLNode`、`XMLParseOptions` | 将格式良好的 XML 1.0 解析为 `Bun.XML` 的紧凑对象或节点树，并可将这两种结构写回 XML |
| `zstdCompress`、`zstdDecompress`、`zstdCompressSync`、`zstdDecompressSync` | 用 Zstandard 将数据压缩为任何 zstd 解码器都能读取的帧，以及解压 zstd 数据 |

### 类型判断

| 导出 | 说明 |
|---|---|
| `isSymbol` | 值是否为 symbol |
| `isNativeFunction` | 函数是否为原生实现 |
| `isHTML` | 字符串看起来是否像 HTML |
| `isXML` | 字符串是否为格式良好的 XML 文档 |

## 错误

这些工具抛出标准的 JavaScript 错误，此外还有一个自定义的错误类；类型判断函数（`is*`）返回 `false`，而不是抛出异常。

| 错误 | 抛出时机 |
|---|---|
| `RangeError` | `new Time()`（以及 `Time` 的比较方法）收到的字符串不是日期；`Time` 实例的 `timezone()` 收到未知时区；`randomString()` 的长度为负数或小数，或者字符集为空；`signedToHex()`/`unsignedToHex()` 收到的数不是整数，或者超出位宽；`hexToSigned()`/`hexToUnsigned()` 的值超过 `Number.MAX_SAFE_INTEGER`；`hexToIEEE754()` 收到的十六进制位数不是 8 或 16；`UUID.v1()`/`UUID.v3()`/`UUID.v4()`/`UUID.v5()`/`UUID.v6()`/`UUID.v7()` 收到的缓冲区过小（此时不会写入任何内容）；`MessagePack.encode()` 收到超出 64 位范围的 `bigint`；`MessagePack.decode()` 收到空的或被截断的字节；`crc32()`/`crc32c()` 的初始值不是 32 位无符号整数；`xxHash32()`/`xxHash64()` 的种子超出范围；`zstdCompress()` 的压缩级别不是整数 |
| `SyntaxError` | `hexToSigned()`、`hexToUnsigned()`、`hexToIEEE754()` 收到不是十六进制数字的字符，或者不含任何数字；`JSON5.parse()`、`JSONC.parse()`、`JSONL.parse()` 和 `JSONLParser` 遇到无法读取的文本（错误消息给出位置） |
| `TypeError` | `UUID.parse()`、`UUID.version()`、`UUID.v3()`/`UUID.v5()` 收到无效的 UUID；`sortKeys()`/`sortObject()` 收到的值既不是普通对象也不是数组；`sortArray()` 按属性排序时，有元素为 `null` 或 `undefined`；`ObjectPath.set()` 的路径经过 `null` 值，或者经过 `__proto__`、`constructor` 或 `prototype`；`templating()` 的模板不是字符串；`SemVer.compare()` 和 `SemVer.sort()` 收到无效的版本号；`JSON5.stringify()` 遇到循环引用；`JSONL.stringify()` 收到没有 JSON 形式的值；`escapeRegExp()` 收到的值不是字符串；`styleText()` 收到未知的格式；`convertColor()` 收到未知的格式；校验和、哈希函数和 `zstdCompress()` 收到的数据既不是字符串也不是字节，`zstdDecompress()` 收到的数据不是字节 |
| `MissingValueError` | `templating()` 的某个占位符没有值，且未设置 `ignoreMissing` |
| `Error` | `objectHash()` 收到 `undefined`、未知的算法或编码，或者在没有设置 `ignoreUnknown` 时收到不支持的类型（`Promise`）；`MessagePack.encode()` 收到函数、symbol、既不是字符串也不是数字的 `Map` 键，或者嵌套超过 100 层；`Statistics` 的方法收到空数组或过短的数组；`zstdDecompress()` 收到的数据不是 zstd 数据、被截断或损坏，或者校验和不符 |

每个辅助函数的类型声明都列出了该函数会抛出的错误。

## 另见

- 网站上的指南：[时间（Time）](https://lakutata.com/zh/guide/Time)、[辅助函数](https://lakutata.com/zh/guide/HelperFunctions)。
- `lakutata` 包中的 `doc/zh/HelperFunctions.md` 和 `doc/zh/Time.md`：辅助函数和 `Time` 的指南。
- `@lakutata/core`（`lakutata`）：`Application`、组件和依赖注入；该包重新导出了 `Time`。
- `@lakutata/security`（`lakutata/security`）：密码、签名和加密；需要将哈希用作秘密时，请使用该包。
