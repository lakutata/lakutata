# Lakutata Helper Functions

`lakutata/utils` (package `@lakutata/utils`) exports the helpers the framework and its applications share: strings,
objects, arrays and sets, hashes, checksums and encodings, UUIDs, versions and data formats (such as JSON5, YAML, TOML
and XML), compression, IP addresses, globs, statistics, and `Time` (see [Time](Time.md)). They are plain functions and
classes with no dependencies: import them wherever they are needed, inside an application or not; nothing needs to be
registered. Each helper is available on every runtime lakutata supports. The `@lakutata/utils` README and each helper's
type declarations provide the details, including the errors they throw.

```typescript
import {Application, Component, Time} from 'lakutata'
import {objectHash, randomString, templating, UUID} from 'lakutata/utils'

class Invitations extends Component {
    public invite(email: string): { id: string, code: string, key: string, message: string } {
        const expires: Time = new Time().timezone('Europe/Paris').add(7, 'days').endOf('day')
        return {
            id: UUID.v4(),
            code: randomString(6, 'numeric'),
            //The same invitation always gives the same key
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

## 1. Strings

| Helper | What it does |
|---|---|
| `camelCase(text)` | Converts a string of any case into camelCase |
| `noCase(text, options?)` | Converts a string of any case into lower case words separated by spaces |
| `templating(template, data, options?)` | Fills the `{key}` placeholders, and the `{{key}}` ones HTML-escaped; `MissingValueError` for a missing value unless `ignoreMissing` |
| `randomString(length?, charset?)` | A random string, from a named character set (`'alphanumeric'`, `'alphabetic'`, `'numeric'`, `'hex'`, `'binary'`, `'octal'`) or a custom one |
| `nonceString()` | A random string of 32 letters and digits |
| `escapeHTML(text)` | Escapes `&`, `<`, `>`, `"` and `'`, for the content of an element or a quoted attribute |
| `escapeRegExp(text)` | Escapes text so that a regular expression built from it matches the text literally, as `RegExp.escape` does |
| `stringWidth(text)` | The number of columns text occupies in a terminal: two for wide characters and emoji, none for combining marks and ANSI escape sequences |
| `wrapAnsi(text, columns, options?)` | Wraps text to a given width, carrying ANSI styles and hyperlinks over to the next line (`hard`, `wordWrap`, `trim`) |
| `sliceAnsi(text, start, end?)` | The part of a string between two columns, with its styles |
| `styleText(format, text, options?)` | Styles text for a terminal as Node.js's `util.styleText` does (modifiers, colors, hexadecimal colors); returns the text unstyled when the stream does not support colors |
| `convertColor(input, format)` | Converts a CSS color, a number or channels into another form: a CSS string (`'hex'`, `'rgb'`, `'rgba'`, `'hsl'`), a number, channels (`'{rgb}'`, `'[rgba]'`…) or a terminal escape sequence (`'ansi-16'`, `'ansi-256'`, `'ansi-16m'`); `null` when the input is not a color |

## 2. Objects, arrays and sets

| Helper | What it does |
|---|---|
| `ObjectPath.get()`, `.set()`, `.has()` | Reads, sets and tests a nested property by its path (`'a.b[0].c'`) |
| `cloneDeep(value)` | A deep copy that keeps classes, collections and circular references |
| `objectHash(value, options?)` | A hash of a value based on its content, regardless of key order |
| `deepMatch(subset, value)` | Whether a value contains a subset: each field of the subset is in the value with a matching value, at every depth |
| `sortArray(array, ...options)` | Sorts an array in place, by its items or their properties (`by`, `order`, `customOrders`, `computed`) |
| `sortKeys(object, options?)` | A copy of a plain object with its keys sorted by a comparison (`deep`, `compare`) |
| `sortObject(object, options?)` | A copy of a plain object with its keys in alphabetical order (`deep`, `order: 'asc' \| 'desc'`) |
| `uniqueArray(array)` | The array without its duplicates |
| `mergeArray`, `mergeSet`, `mergeMap` | Merge two arrays, sets or maps into a new one |
| `arrayToSet`, `setToArray`, `objectToMap` | Conversions between collections |
| `getObjectPropertyPaths`, `getObjectNestingDepth`, `isEmptyObject` | The paths to an object's leaf values, its depth, whether it has no own property |
| `objectConstructor`, `objectPrototype`, `objectParentConstructor(s)`, `isSubclassOf` | Classes and their ancestors |
| `Statistics` | Means, quantiles, deviations, regressions, distributions and random samples of numbers |
| `BloomFilter` | A compact set that tells whether an element may have been added: it always answers yes for an element added, and answers yes for an element never added only with the probability set as its error rate (about 1.2 bytes per element at 1%); elements cannot be removed |
| `CuckooFilter` | A compact set of the same kind from which elements can also be removed (`delete()`); it holds at least its capacity, and once full, `add()` returns `false` |

```typescript
import {camelCase, noCase, ObjectPath, sortArray, sortObject, templating, uniqueArray} from 'lakutata/utils'

console.log(camelCase('user_id'), '|', noCase('XMLHttpRequest'))
//userId | xml http request

const config: Record<string, any> = {db: {hosts: [{name: 'primary', port: 5432}]}}
console.log(ObjectPath.get<number>(config, 'db.hosts[0].port'))
//5432

//{{name}} escapes the HTML, {name} does not
console.log(templating('<p>Hello {{name}}</p>', {name: '<b>Ada</b>'}))
//<p>Hello &lt;b&gt;Ada&lt;/b&gt;</p>

type Person = { name: string, age: number }
const people: Person[] = [{name: 'Bob', age: 30}, {name: 'Ada', age: 30}, {name: 'Cy', age: 20}]
//In place: the oldest first, by name among the same age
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
//Chinese, Japanese and Korean characters take two columns
console.log(stringWidth('古池や'), JSON.stringify(wrapAnsi('The quick brown fox', 10)))
//6 "The quick\nbrown fox"
console.log(convertColor('rebeccapurple', 'hex'), convertColor('#f80', '{rgb}'))
//#663399 {r: 255, g: 136, b: 0}
console.log(deepMatch({customer: {country: 'GB'}}, {id: 7, customer: {name: 'Ada', country: 'GB'}}))
//true
```

```typescript
import {BloomFilter, CuckooFilter} from 'lakutata/utils'

//About 1.2 MB for a million URLs at 1%, whatever their length
const crawled: BloomFilter = new BloomFilter({capacity: 1000000, errorRate: 0.01})
crawled.add('https://example.com/')
console.log(crawled.has('https://example.com/'), crawled.has('https://example.com/new'))
//true false
const online: CuckooFilter = new CuckooFilter({capacity: 10000})
online.add('user-7')
console.log(online.has('user-7'), online.delete('user-7'), online.has('user-7'))
//true true false
//Both are saved and read back as bytes
console.log(BloomFilter.fromBytes(crawled.toBytes()).has('https://example.com/'))
//true
```

## 3. Hashes, checksums, encodings and identifiers

| Helper | What it does |
|---|---|
| `md5(text)`, `sha1(text)`, `sha256(text)` | A string's digest, as a `Buffer` (for checksums; for passwords and secrets, see [Security](Security.md)) |
| `crc32(data, initial?)`, `crc32c(data, initial?)` | The CRC-32 checksum (zlib, gzip, ZIP, PNG) and the CRC-32C checksum (iSCSI, ext4, Kafka); both can be computed incrementally |
| `xxHash32(data, seed?)`, `xxHash64(data, seed?)` | Fast non-cryptographic hashes for cache keys, sharding and checksums |
| `MessagePack` | Serializes values to and from MessagePack bytes or strings |
| `UUID` | Generates (`v1`, `v3`, `v4`, `v5`, `v6`, `v7`), validates, parses and stringifies UUIDs; version 7 UUIDs sort by their creation time, which suits database keys |
| `URLBuilder` | Parses a URL of any scheme into its attributes, or builds one from them |
| `hexToUnsigned`, `unsignedToHex(value, bits = 32)` | Converts between hexadecimal and unsigned integers (8 to 128 bits) |
| `hexToSigned`, `signedToHex(value, bits = 32)` | Converts between hexadecimal and signed integers (two's complement) |
| `hexToIEEE754`, `ieee754ToHex` | Converts between hexadecimal and IEEE 754 floating point numbers |
| `IP`, `IPv4`, `IPv6` | Validate, convert and compare IP addresses and CIDR blocks |

```typescript
import {crc32, hexToSigned, md5, objectHash, sha256, signedToHex, UUID, xxHash64} from 'lakutata/utils'

console.log(sha256('hello').toString('hex').slice(0, 16), md5('hello').length)
//2cf24dba5fb0a30e 16
//Deeply equal values give the same hash, whatever the order of their keys
console.log(objectHash({a: 1, b: 2}) === objectHash({b: 2, a: 1}))
//true
console.log(signedToHex(-2, 16), hexToSigned('FFFE'))
//FFFE -2
console.log(UUID.validate(UUID.v4()))
//true
console.log(crc32('123456789').toString(16), xxHash64('abc').toString(16))
//cbf43926 44bc2cf5ad770999
//Successive version 7 UUIDs sort in creation order
const first: string = UUID.v7()
console.log(first < UUID.v7())
//true
```

## 4. Versions and data formats

| Helper | What it does |
|---|---|
| `SemVer` | Parses, validates, compares and sorts semantic versions, and tests them against ranges (`satisfies`, `maxSatisfying`, `minSatisfying`) by the rules of npm's semver |
| `JSON5` | `parse` and `stringify` for JSON5: comments, unquoted keys, single quotes, trailing commas, hexadecimal numbers |
| `JSONC` | `parse` for JSON with comments and trailing commas, as `tsconfig.json` files are written |
| `JSONL` | `parse` and `stringify` for JSON Lines, and `parser()` for text that arrives in chunks (from a socket or a child process) |
| `parseEnv(content)` | The variables of a `.env` file, parsed as Node.js parses them; `process.env` is not changed |
| `YAML` | `parse`, `parseAll` and `stringify` for YAML 1.2 (core schema), with anchors, aliases and merge keys (`<<`); `parse` gives an array for a text with several documents, `parseAll` always gives one |
| `TOML` | `parse` and `stringify` for TOML 1.1; dates and times are `TOMLDateTime` values, which keep their offset and all digits of fractional seconds; with `{bigint: true}`, integers beyond the safe integer range are read as `bigint` values (otherwise they are refused) |
| `XML` | `parse` and `stringify` for XML 1.0: `parse` gives a compact object (`{item: {'@id': '7', '#text': 'Book'}}`) or, with `{compact: false}`, a node tree in document order, and `stringify` writes either. The document must be well-formed; internal entities are expanded, and external entities are never read |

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
//Each push returns the values of the lines it completes
const parser: JSONLParser = JSONL.parser()
console.log(parser.push('{"id":1}\n{"id"'), parser.push(':2}\n'), parser.end())
//[{id: 1}] [{id: 2}] []
console.log(parseEnv('PORT=8080\nGREETING="Hello\\nWorld" # two lines\n'))
//{GREETING: 'Hello\nWorld', PORT: '8080'}
```

On every runtime, `YAML`, `TOML` and `XML` parse and write as `Bun.YAML`, `Bun.TOML` and `Bun.XML` do.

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

## 5. Compression

| Helper | What it does |
|---|---|
| `zstdCompress(data, options?)`, `zstdDecompress(data)` | Compresses data with Zstandard into a single frame that any zstd decoder can read (`level`, 3 by default; `checksum`, on by default), and decompresses zstd data, verifying its checksum |
| `zstdCompressSync(data, options?)`, `zstdDecompressSync(data)` | The same, synchronously |

```typescript
import {zstdCompress, zstdDecompress} from 'lakutata/utils'

const text: string = 'All work and no play makes Jack a dull boy. '.repeat(100)
const compressed: Buffer = await zstdCompress(text)
console.log(compressed.length < text.length, (await zstdDecompress(compressed)).toString() === text)
//true true
```

## 6. Async, process and files

| Helper | What it does |
|---|---|
| `delay(ms)` | Waits for a number of milliseconds |
| `gracefulExit` | Exits the process once cleanup functions have run |
| `pathExists(path)`, `isPath(text)` | Whether a file or directory exists; whether a string looks like a path |
| `which(command, options?)` | The path of a program found in the directories of `PATH` (trying the extensions of `PATHEXT` on Windows), or `null` |
| `Glob(patterns, options?)`, `GlobSync`, `isGlobString` | The files matching glob patterns; whether a string is a glob pattern |
| `isPromise`, `isPromiseLike`, `isAbortError` | Whether a value is a promise or a thenable; whether an error is a Node.js abort error |
| `isSymbol`, `isNativeFunction`, `isHTML`, `isXML` | Type guards |
| `As<T>(value)`, `DevNull(...args)` | A cast for the type checker only; a function that ignores its arguments |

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

The type guards (`is…`) return `false` instead of throwing; the other helpers throw standard JavaScript errors
(`RangeError`, `TypeError`, and `SyntaxError` for text the parsers cannot read), and `templating()` throws a
`MissingValueError`.
