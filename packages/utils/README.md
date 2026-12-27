# @lakutata/utils

English | [中文](README_zh-CN.md)

The utilities of the Lakutata framework. `Time` is a date and time in an IANA time zone, with a moment-style API
(formatting, calendar arithmetic across daylight saving time changes, comparisons). The helpers, shared by the framework
and its applications, cover strings and terminal text, objects, arrays and sets, hashes, checksums and encodings, UUIDs,
versions and data formats (SemVer, JSON5, JSONC, JSON Lines, YAML, TOML, XML, `.env` files), Zstandard compression, IP
addresses, globs and statistics. They are plain functions and classes that can be used anywhere, inside an application
or not, and are available on every runtime lakutata supports. The umbrella package `lakutata` re-exports them as
`lakutata/utils`, and also exports `Time` from `lakutata` itself.

## Installation

```shell
npm install lakutata
```

It has no optional dependencies: everything is built on Node.js (`>=18.10.0`) and its `Intl` time zone data.

## Usage

### The helpers in an application

Import the helpers where you need them; they do not need to be registered.

```typescript
import {Application, Component, Time} from 'lakutata'
import {objectHash, randomString, templating, UUID} from 'lakutata/utils'

class Invitations extends Component {
    public invite(email: string): {id: string, code: string, key: string, message: string, expires: string} {
        const expires: Time = new Time().timezone('Europe/Paris').add(7, 'days').endOf('day')
        return {
            id: UUID.v4(),
            code: randomString(6, 'numeric'),
            //The same invitation always gives the same key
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

### Strings, objects and collections

```typescript
import {camelCase, mergeMap, noCase, ObjectPath, sortArray, sortObject, templating, uniqueArray} from 'lakutata/utils'

console.log(camelCase('user_id'), '|', noCase('XMLHttpRequest'))
//userId | xml http request

const config: Record<string, any> = {db: {hosts: [{name: 'primary', port: 5432}]}}
console.log(ObjectPath.get<number>(config, 'db.hosts[0].port'))
//5432
//{{name}} escapes the HTML, {name} does not
console.log(templating('<p>Hello {{name}}</p>', {name: '<b>Ada</b>'}))
//<p>Hello &lt;b&gt;Ada&lt;/b&gt;</p>

type Person = {name: string, age: number}
const people: Person[] = [{name: 'Bob', age: 30}, {name: 'Ada', age: 30}, {name: 'Cy', age: 20}]
//In place: the oldest first, by name among the same age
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

### HTML, regular expressions, terminals and colors

```typescript
import {convertColor, deepMatch, escapeHTML, escapeRegExp, sliceAnsi, stringWidth, styleText, wrapAnsi} from 'lakutata/utils'

console.log(escapeHTML('<b>Tom & Jerry</b>'))
//&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;
console.log(new RegExp(`^${escapeRegExp('$5.00 (tax)')}$`).test('$5.00 (tax)'))
//true
//Chinese, Japanese and Korean characters take two columns, the escape sequences none
console.log(stringWidth('古池や'), stringWidth(styleText('red', 'error', {validateStream: false})))
//6 5
console.log(JSON.stringify(wrapAnsi('The quick brown fox', 10)), sliceAnsi('hello world', 6))
//"The quick\nbrown fox" world
console.log(convertColor('rebeccapurple', 'hex'), convertColor('hsl(120 100% 25%)', 'rgb'))
//#663399 rgb(0, 128, 0)
console.log(deepMatch({customer: {country: 'GB'}}, {id: 7, customer: {name: 'Ada', country: 'GB'}}))
//true
```

### Hashes, checksums, encodings and identifiers

```typescript
import {crc32, md5, MessagePack, objectHash, sha256, signedToHex, hexToSigned, UUID, xxHash64} from 'lakutata/utils'

console.log(sha256('hello').toString('hex').slice(0, 16), md5('hello').length)
//2cf24dba5fb0a30e 16
//Deeply equal values give the same hash, whatever the order of their keys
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
//Version 7 UUIDs sort by their creation time
const first: string = UUID.v7()
console.log(first < UUID.v7())
//true
//The checksum of a long input can be computed incrementally
console.log(crc32('6789', crc32('12345')).toString(16), xxHash64('abc').toString(16))
//cbf43926 44bc2cf5ad770999
```

### Versions and data formats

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
//JSON Lines text in chunks: each push returns the values of the lines it completes
const parser: JSONLParser = JSONL.parser()
console.log(parser.push('{"id":1}\n{"id"'), parser.push(':2}\n'), parser.end())
//[{id: 1}] [{id: 2}] []
console.log(parseEnv('PORT=8080\nGREETING="Hello\\nWorld" # two lines\n'))
//{GREETING: 'Hello\nWorld', PORT: '8080'}
```

```typescript
import {TOML, type TOMLDateTime, XML, YAML} from 'lakutata/utils'

//YAML 1.2: anchors, aliases and merge keys
console.log(YAML.parse('defaults: &d {restart: always}\nweb: {<<: *d, port: 80}').web)
//{restart: 'always', port: 80}
console.log(YAML.stringify({name: 'app', replicas: 2}, null, 2))
//name: app
//replicas: 2
//TOML 1.1: dates and times as TOMLDateTime values
const released: TOMLDateTime = TOML.parse('released = 1979-05-27T00:32:00-07:00').released
console.log(released.kind, released.offset, released.toDate().toISOString())
//offset-date-time -07:00 1979-05-27T07:32:00.000Z
console.log(TOML.stringify({package: {name: 'app', version: '1.0.0'}}))
//[package]
//name = "app"
//version = "1.0.0"
//XML 1.0: a compact object or a node tree
console.log(XML.parse('<item id="7">Book</item>'), XML.parse('<p>a<b>x</b></p>', {compact: false}).children)
//{item: {'@id': '7', '#text': 'Book'}} ['a', {name: 'b', attributes: {}, children: ['x']}]
console.log(XML.stringify({item: {'@id': 7, '#text': 'Book'}}))
//<item id="7">Book</item>
```

### Compression

```typescript
import {zstdCompress, zstdDecompress} from 'lakutata/utils'

const text: string = 'All work and no play makes Jack a dull boy. '.repeat(100)
const compressed: Buffer = await zstdCompress(text, {level: 19})
console.log(compressed.length < text.length, (await zstdDecompress(compressed)).toString() === text)
//true true
```

### Files, programs, async and statistics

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

### Time

A `Time` is an instant in a time zone: `new Time()` is the current time in the default zone (the `TZ` environment
variable, else the system's zone), and `timezone(name)` returns the same instant in another zone. `Time` methods never
modify the instance: setters and arithmetic return a new `Time`.

#### Time zones

```typescript
import {Time} from 'lakutata'

//An ISO 8601 string with an offset (or Z) is exact; without one, it is read in the default time zone
const meeting: Time = new Time('2024-03-09T15:00:00Z')
console.log(meeting.timezone('Asia/Shanghai').format(), meeting.timezone('America/New_York').format())
//2024-03-09T23:00:00+08:00 2024-03-09T10:00:00-05:00
const paris: Time = meeting.timezone('Europe/Paris')
console.log(paris.timezone(), paris.utcOffset(), paris.hours())
//Europe/Paris 60 16
//Set the wall clock fields in the zone
console.log(paris.hours(9).minutes(30).format())
//2024-03-09T09:30:00+01:00
console.log(Time.timezones().includes('Asia/Kolkata'))
//true
```

A string without an offset, and an array of wall clock fields, are read in the default zone by the constructor, and in
the instance's zone by its comparisons and `diff()` (`paris.isSame('2024-03-09', 'day')` compares with that day in
Paris). `timezone()` throws a `RangeError` for a zone that the runtime does not know, and `timezone('')` returns the
default zone. Methods inherited from `Date` (`getHours()`, `setHours()`…) use the process's time zone, and their setters
modify the instance: use the `Time` methods instead.

#### Formatting

`format()` takes moment's format tokens (in English); text in brackets is kept unchanged.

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

#### Arithmetic and comparisons

```typescript
import {Time} from 'lakutata'

const start: Time = new Time('2024-03-09T12:00:00Z').timezone('America/New_York')
//The days keep the wall clock across the daylight saving time change, the hours move the instant
console.log(start.add(1, 'day').format(), start.add(24, 'hours').format())
//2024-03-10T07:00:00-04:00 2024-03-10T08:00:00-04:00
//A month without the day takes its last day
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

- `add()` and `subtract()` move the wall clock for years, quarters, months, weeks and days (fractions are rounded:
  `1.5` days is 2 days), and the instant for hours, minutes, seconds and milliseconds.
- A wall clock time skipped by a daylight saving time change (02:30 when the clocks jump from 02:00 to 03:00) moves
  forward by the length of the gap (to 03:30), whatever time it was computed from. A time that occurs twice (when the
  clocks are turned back) keeps the offset of the time it was computed from when possible, and is otherwise the
  earlier one.
- `diff()` is `this - other`, truncated toward zero unless its third argument is `true`; months are counted as
  calendar months, and days as wall clock days.
- An invalid time (an array field out of range) does not throw: its `format()` returns `'Invalid date'`, and
  `Time.max()` and `Time.min()` ignore it.

## API

All of them are exported by `lakutata/utils` and `@lakutata/utils`, and `Time` also by `lakutata`. The typings
document every declaration, with examples.

### Time

| Export | What it is |
|---|---|
| `Time` | A date and time in a time zone: `timezone`, the field getters and setters (`year`, `month`, `date`, `hours`, `weekday`, `isoWeeks`…), `get`/`set`, `add`/`subtract`, `startOf`/`endOf`, `format`, `diff`, `isBefore`/`isSame`/`isAfter`/`isBetween`, `toObject`, `clone`; the static `timezones`, `max`, `min` |
| `TimeInput` | What `new Time()` and the comparisons accept: a `Time`, a `Date`, milliseconds, a date string, the wall clock fields |
| `TimeObject` | The wall clock fields returned by `toObject()` |
| `UnitOfTime` | The units of the `Time` methods (`'day'`, `'days'`, `'d'`…) |

### Strings

| Export | What it is |
|---|---|
| `camelCase` | Convert a string of any case into camelCase |
| `noCase`, `NoCaseOptions`, `SplitOptions` | Convert a string of any case into lower case words separated by spaces |
| `templating`, `TemplatingOptions`, `MissingValueError` | Fill a template's `{key}` and `{{key}}` (HTML-escaped) placeholders |
| `randomString` | A random string of a specified length, from a named or custom character set |
| `nonceString` | A random string of 32 letters and digits |
| `escapeHTML` | Escape `&`, `<`, `>`, `"` and `'` for the content of an element or a quoted attribute |
| `escapeRegExp` | Escape text so that a regular expression built from it matches the text literally, as `RegExp.escape` does |

### Terminal text and colors

| Export | What it is |
|---|---|
| `stringWidth` | The number of columns text occupies in a terminal (two for wide characters and emoji, none for combining marks and ANSI escape sequences) |
| `wrapAnsi`, `WrapAnsiOptions` | Wrap text to a given width, carrying ANSI styles and hyperlinks over to the next line |
| `sliceAnsi` | The part of a string between two columns, with its styles |
| `styleText`, `StyleTextFormat`, `StyleTextOptions` | Style text for a terminal as Node.js's `util.styleText` does, hexadecimal colors included; unstyled when the stream does not support colors |
| `convertColor`, `ColorInput`, `ColorObject`, `ColorArray`, `ColorFormat`, `ColorFormatOutput` | Convert a CSS color, a number or channels into a CSS string, a number, channels or a terminal escape sequence |

### Objects and classes

| Export | What it is |
|---|---|
| `As` | Cast a value to a type, for the type checker only |
| `cloneDeep` | Deep-copy a value, keeping its classes, collections and circular references |
| `ObjectPath` | Get, set and test a nested property by its path (`'a.b[0].c'`); paths through a prototype are refused |
| `getObjectPropertyPaths` | List the paths to an object's leaf values |
| `getObjectNestingDepth` | Measure how deeply an object nests |
| `isEmptyObject` | Whether a value is empty: `null`, `undefined`, an empty `Map` or `Set`, an object without own properties |
| `objectHash`, `ObjectHashOptions` | Hash a value based on its content, regardless of key order |
| `deepMatch` | Whether a value contains a subset: each field of the subset in the value with a matching value, at every depth |
| `sortKeys`, `SortKeysOptions` | Copy a plain object with its keys sorted by a comparison function |
| `sortObject`, `SortObjectOptions` | Copy a plain object with its keys in alphabetical order |
| `objectToMap` | Convert an object into a map of its properties |
| `objectConstructor` | An object's class |
| `objectPrototype` | A class's prototype |
| `objectParentConstructor`, `objectParentConstructors` | A class's parent class, and all its ancestors |
| `isSubclassOf` | Whether a class extends another one |

### Arrays and sets

| Export | What it is |
|---|---|
| `sortArray`, `SortArrayOptions` | Sort an array in place by its items or their properties |
| `uniqueArray` | Remove duplicates from an array |
| `mergeArray`, `mergeSet`, `mergeMap` | Merge two arrays, sets or maps into a new one |
| `arrayToSet`, `setToArray` | Convert between an array and a set |
| `convertArrayLikeToIterable`, `convertArrayLikeToStream` | Iterate or stream the items of a string, a buffer or a typed array |
| `Statistics`, `LinearRegression` | Means, quantiles, deviations, regressions, distributions and random samples of numbers |
| `BloomFilter`, `BloomFilterOptions` | A Bloom filter: a compact set telling whether an element may have been added, with a false positive rate set when it is created |
| `CuckooFilter`, `CuckooFilterOptions` | A cuckoo filter: a compact set of the same kind from which elements can also be removed; once full, `add()` returns `false` |

### Async, process and files

| Export | What it is |
|---|---|
| `delay` | Wait for a number of milliseconds |
| `gracefulExit` | Exit the process once cleanup functions have run |
| `DevNull` | Accept any arguments and ignore them |
| `isPromise`, `isPromiseLike` | Whether a value is a real promise, or any thenable |
| `isAbortError` | Whether an error is an abort error: named `AbortError` (`AbortController.abort()`, `fetch`) or with the code `ABORT_ERR` (Node.js) |
| `pathExists` | Whether a file or a directory exists |
| `isPath` | Whether a string has the form of a file system path |
| `Glob`, `GlobSync`, `GlobOptions` | List the files matching glob patterns |
| `isGlobString` | Whether a string is a glob pattern |
| `which`, `WhichOptions` | The path of a program found in the directories of `PATH` (with the extensions of `PATHEXT` on Windows), or `null` |

### Encodings, hashes and identifiers

| Export | What it is |
|---|---|
| `md5`, `sha1`, `sha256` | A string's digest, as a `Buffer` |
| `crc32`, `crc32c`, `ChecksumInput` | The CRC-32 (zlib, gzip, ZIP, PNG) and CRC-32C (iSCSI, ext4, Kafka) checksums of a string or bytes; both can be computed incrementally |
| `xxHash32`, `xxHash64` | The 32-bit and 64-bit xxHash: fast non-cryptographic hashes for cache keys, sharding and checksums |
| `MessagePack` | Serialize values to and from MessagePack bytes or strings (a `Map` decodes as an object, a `Set` as an array) |
| `UUID`, `UUIDTypes`, `UUIDVersion1Options`, `UUIDVersion4Options`, `UUIDVersion6Options`, `UUIDVersion7Options` | Generate (v1, v3, v4, v5, v6, v7), validate, parse and stringify UUIDs |
| `URLBuilder`, `URLAttributes` | Parse a URL of any scheme into its attributes, or build one from them |
| `hexToUnsigned`, `unsignedToHex` | Convert between hexadecimal and unsigned integers |
| `hexToSigned`, `signedToHex` | Convert between hexadecimal and signed integers (two's complement) |
| `hexToIEEE754`, `ieee754ToHex` | Convert between hexadecimal and IEEE 754 floating-point numbers |
| `IP`, `IPv4`, `IPv6`, `IPBinHex`, `IPv4Subnet`, `IPv6Subnet`, `IPv6Result` | Validate, convert and compare IP addresses and CIDR blocks |

### Versions, data formats and compression

| Export | What it is |
|---|---|
| `SemVer`, `SemVerParts`, `SemVerRangeOptions` | Parse, validate, compare and sort semantic versions, and test them against ranges, by the rules of semver |
| `JSON5` | Parse and write JSON5 (comments, unquoted keys, single quotes, trailing commas, hexadecimal numbers) |
| `JSONC` | Parse JSON with comments and trailing commas (`tsconfig.json`) |
| `JSONL`, `JSONLParser` | Parse and write JSON Lines, also in chunks as they arrive |
| `parseEnv` | The variables of a `.env` file, parsed as Node.js parses them |
| `YAML` | Parse and write YAML 1.2 (the core schema, anchors, aliases and merge keys), as `Bun.YAML` does |
| `TOML`, `TOMLDateTime`, `TOMLDateTimeKind`, `TOMLParseOptions` | Parse and write TOML 1.1, as `Bun.TOML` does; dates and times keep their offset and all digits of fractional seconds |
| `XML`, `XMLNode`, `XMLParseOptions` | Parse well-formed XML 1.0 into the compact object or the node tree of `Bun.XML`, and write either back |
| `zstdCompress`, `zstdDecompress`, `zstdCompressSync`, `zstdDecompressSync` | Compress data with Zstandard into a single frame that any zstd decoder can read, and decompress zstd data |

### Type guards

| Export | What it is |
|---|---|
| `isSymbol` | Whether a value is a symbol |
| `isNativeFunction` | Whether a function is implemented natively |
| `isHTML` | Whether a string looks like HTML |
| `isXML` | Whether a string is a well-formed XML document |

## Errors

The utilities throw standard JavaScript errors, plus one package-specific error class; the guards (`is*`) return `false`
instead of throwing.

| Error | Thrown when |
|---|---|
| `RangeError` | `new Time()` (and the `Time` comparisons) with a string that is not a date; the `timezone()` of a `Time` with an unknown time zone; `randomString()` with a negative or fractional length or an empty character set; `signedToHex()`/`unsignedToHex()` with a number that is not an integer or does not fit in the width; `hexToSigned()`/`hexToUnsigned()` with a value beyond `Number.MAX_SAFE_INTEGER`; `hexToIEEE754()` with a number of digits other than 8 or 16; `UUID.v1()`/`UUID.v3()`/`UUID.v4()`/`UUID.v5()`/`UUID.v6()`/`UUID.v7()` with a buffer that is too small (nothing is written); `MessagePack.encode()` with a `bigint` outside the 64-bit ranges; `MessagePack.decode()` with empty or truncated bytes; `crc32()`/`crc32c()` with an initial value that is not a 32-bit unsigned integer; `xxHash32()`/`xxHash64()` with a seed outside its range; `zstdCompress()` with a level that is not an integer |
| `SyntaxError` | `hexToSigned()`, `hexToUnsigned()`, `hexToIEEE754()` with a character that is not a hexadecimal digit, or with no digits; `JSON5.parse()`, `JSONC.parse()`, `JSONL.parse()` and a `JSONLParser` with text they cannot read (the message gives the position) |
| `TypeError` | `UUID.parse()`, `UUID.version()`, `UUID.v3()`/`UUID.v5()` with an invalid UUID; `sortKeys()`/`sortObject()` with a value that is not a plain object or an array; `sortArray()` by a property, when an item is `null` or `undefined`; `ObjectPath.set()` through a `null` value, or with a path through `__proto__`, `constructor` or `prototype`; `templating()` with a template that is not a string; `SemVer.compare()` and `SemVer.sort()` with an invalid version; `JSON5.stringify()` with a circular reference; `JSONL.stringify()` with a value that has no JSON form; `escapeRegExp()` with a value that is not a string; `styleText()` with an unknown format; `convertColor()` with an unknown format; the checksums, the hashes and `zstdCompress()` with data that is neither a string nor bytes, `zstdDecompress()` with data that is not bytes |
| `MissingValueError` | `templating()` with a placeholder that has no value, unless `ignoreMissing` is set |
| `Error` | `objectHash()` with `undefined`, an unknown algorithm or encoding, or an unsupported type (a `Promise`) without `ignoreUnknown`; `MessagePack.encode()` with a function, a symbol, a `Map` key that is neither a string nor a number, or more than 100 levels of nesting; the `Statistics` methods with an array that is empty or too short; `zstdDecompress()` with data that is not zstd data, is truncated or corrupt, or fails its checksum |

Each helper's typings list the errors it throws.

## See also

- The guides on the website: [Time](https://lakutata.com/guide/Time) and
  [Helper Functions](https://lakutata.com/guide/HelperFunctions).
- `doc/en/HelperFunctions.md` and `doc/en/Time.md` in the `lakutata` package (Chinese versions in `doc/zh`): the
  guides to the helpers and to `Time`.
- `@lakutata/core` (`lakutata`): `Application`, components and dependency injection; it re-exports `Time`.
- `@lakutata/security` (`lakutata/security`): passwords, signatures and encryption, for hashes used as secrets.
