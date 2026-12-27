import {describe, it} from 'node:test'
import assert from 'node:assert'
import {XML} from '../lib/helpers/XML.js'

/**
 * Whether a text is refused as not well-formed
 * @param text
 */
function refused(text: string): boolean {
    try {
        XML.parse(text)
        return false
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        return true
    }
}

describe('XML', (): void => {
    describe('parse: the compact object', (): void => {
        it('gives the text of an element with no attribute and no child element, comments and instructions left out', (): void => {
            assert.deepStrictEqual(XML.parse('<r>  a<!--c-->b<?pi d?><![CDATA[ <c> ]]>&amp;&#65;  </r>'), {r: '  ab <c> &A  '})
            assert.deepStrictEqual(XML.parse('<r/>'), {r: ''})
            assert.deepStrictEqual(XML.parse('<r></r>'), {r: ''})
        })

        it('gives an object of the attributes, the child elements (arrays when repeated) and #text, in the order they appear', (): void => {
            const value: any = XML.parse('<r b="1"><x/>t<y>2</y><x>3</x></r>')
            assert.deepStrictEqual(value, {r: {'@b': '1', x: ['', '3'], '#text': 't', y: '2'}})
            assert.deepStrictEqual(Object.keys(value.r), ['@b', 'x', '#text', 'y'])
            assert.deepStrictEqual(XML.parse('<r a="1">  </r>'), {r: {'@a': '1', '#text': '  '}})
            assert.deepStrictEqual(XML.parse('<r a="1"></r>'), {r: {'@a': '1'}})
        })

        it('leaves out the runs of white space only between child elements, and keeps the other runs exactly', (): void => {
            assert.deepStrictEqual(XML.parse('<r>\n  <a>1</a>\n  text\n  <a>2</a>\n</r>'), {r: {a: ['1', '2'], '#text': '\n  text\n  '}})
            assert.deepStrictEqual(XML.parse('<p> a <b/> c </p>'), {p: {'#text': ' a  c ', b: ''}})
            assert.deepStrictEqual(XML.parse('<r><x/> <!--c--> t</r>'), {r: {x: '', '#text': '  t'}})
            assert.deepStrictEqual(XML.parse('<r><x/>&#32;<![CDATA[ ]]></r>'), {r: {x: ''}})
        })

        it('keeps the prefixes of names, and makes __proto__ an own property', (): void => {
            assert.deepStrictEqual(XML.parse('<r xmlns:p="u" p:a="1"><p:c/></r>'), {r: {'@xmlns:p': 'u', '@p:a': '1', 'p:c': ''}})
            const value: any = XML.parse('<__proto__><x/></__proto__>')
            assert.strictEqual(Object.getPrototypeOf(value), Object.prototype)
            assert.deepStrictEqual(Object.keys(value), ['__proto__'])
        })
    })

    describe('parse: the node tree', (): void => {
        it('gives the root element with its text as written, its elements, comments and processing instructions', (): void => {
            assert.deepStrictEqual(XML.parse('<?xml version="1.0"?><!--out--><p class="x">a<!-- c -->b<?pi   d ?><b>x</b>&amp;<br/></p>', {compact: false}), {
                name: 'p',
                attributes: {class: 'x'},
                children: ['a', {comment: ' c '}, 'b', {target: 'pi', data: 'd '}, {name: 'b', attributes: {}, children: ['x']}, '&', {name: 'br', attributes: {}, children: []}]
            })
        })

        it('checks its options', (): void => {
            assert.throws((): unknown => XML.parse('<r/>', (() => 1) as any), TypeError)
            assert.throws((): unknown => XML.parse('<r/>', {compact: 1} as any), TypeError)
            assert.deepStrictEqual(XML.parse('<r/>', {}), {r: ''})
        })
    })

    describe('parse: the document type declaration', (): void => {
        it('expands internal entities, markup included, in content and in attribute values', (): void => {
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r [<!ENTITY e "<b>x</b>t"><!ENTITY v "v">]><r a="&v;&#60;">&e;</r>'), {r: {'@a': 'v<', b: 'x', '#text': 't'}})
            assert.ok(refused('<!DOCTYPE r [<!ENTITY v "v&#60;">]><r a="&v;"/>'))
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r [<!ENTITY % p "<!ENTITY e \'w\'>"> %p;]><r>&e;</r>'), {r: 'w'})
        })

        it('gives the default attributes and normalizes attribute values by their declared type', (): void => {
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r [<!ATTLIST r z CDATA "1" n NMTOKENS "  x   y " t NMTOKENS #IMPLIED>]><r m="a\nb\tc" t=" p  q "/>'), {r: {'@m': 'a b c', '@t': 'p q', '@z': '1', '@n': 'x y'}})
            assert.deepStrictEqual(XML.parse('<r a="&#10;&#9;"/>'), {r: {'@a': '\n\t'}})
        })

        it('refuses undeclared entities, and leaves the references entities declared elsewhere may answer', (): void => {
            assert.ok(refused('<r>&x;</r>'))
            assert.ok(refused('<?xml version="1.0" standalone="yes"?><!DOCTYPE r SYSTEM "r.dtd"><r>&x;</r>'))
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r SYSTEM "r.dtd"><r a="&x;">&x;</r>'), {r: {'@a': '&x;', '#text': '&x;'}})
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r [<!ENTITY x SYSTEM "x.xml">]><r>&x;</r>'), {r: '&x;'})
            assert.deepStrictEqual(XML.parse('<!DOCTYPE r [<!ENTITY % p SYSTEM "p.dtd"> %p; <!ENTITY e "v">]><r>&e;</r>'), {r: '&e;'})
            assert.ok(refused('<!DOCTYPE r [<!ENTITY x SYSTEM "x.xml">]><r a="&x;"/>'))
            assert.ok(refused('<!DOCTYPE r [<!NOTATION n SYSTEM "n"><!ENTITY x SYSTEM "x" NDATA n>]><r>&x;</r>'))
        })

        it('bounds the expansion of entities: no recursion, 256 references open at once, the amplification of the text', (): void => {
            assert.ok(refused('<!DOCTYPE r [<!ENTITY a "&b;"><!ENTITY b "&a;">]><r>&a;</r>'))
            let chain: string = '<!DOCTYPE r [<!ENTITY e0 "x">'
            for (let level: number = 1; level < 300; level++) chain += `<!ENTITY e${level} "&e${level - 1};">`
            assert.ok(refused(`${chain}]><r>&e299;</r>`))
            let laughs: string = '<!DOCTYPE r [<!ENTITY l0 "lollollollollollollollollollol">'
            for (let level: number = 1; level < 10; level++) laughs += `<!ENTITY l${level} "${`&l${level - 1};`.repeat(10)}">`
            assert.throws((): unknown => XML.parse(`${laughs}]><r>&l9;</r>`), /amplification/)
        })
    })

    describe('parse: well-formedness', (): void => {
        it('refuses what XML 1.0 forbids', (): void => {
            const malformed: string[] = [
                '', 'text', '<r>', '<r></s>', '<r/><s/>', '<r/>x', 'x<r/>', '<r a="1" a="2"/>', '<r a=1/>', '<r a="<"/>', '<r a="1"b="2"/>',
                '<r>]]></r>', '<r>&;</r>', '<r>&#0;</r>', '<r>&#xD800;</r>', '<r>&amp</r>', '<r><!-- a -- b --></r>', '<r><!-- a ---></r>',
                '<r><?xml version="1.0"?></r>', '<?xml version="1.0"?><?xml version="1.0"?><r/>', ' <?xml version="1.0"?><r/>', '<?xml version="2.0"?><r/>',
                '<?xml encoding="UTF-8"?><r/>', '<?xml version="1.0" standalone="maybe"?><r/>', '<?xml version="1.0" standalone="yes" encoding="UTF-8"?><r/>',
                '<1r/>', '<r 1a="x"/>', '<r>\u0001</r>', '<r>\uFFFE</r>', '<r>\uD800</r>', '<!DOCTYPE r><!DOCTYPE r><r/>', '<r/><!DOCTYPE r>',
                '<!DOCTYPE r [<!ELEMENT r (a,b|c)>]><r/>', '<!DOCTYPE r [<!ELEMENT r (#PCDATA|a)>]><r/>', '<!DOCTYPE r [<!ATTLIST r a BOGUS #IMPLIED>]><r/>',
                '<!DOCTYPE r [<!ENTITY e "%p;">]><r/>', '<!DOCTYPE r [<!ENTITY e "<b>">]><r>&e;</r>', '<!DOCTYPE r [<!ENTITY e "</r>">]><r>&e;',
                '<!DOCTYPE r [<!ENTITY % p "x"><!ENTITY e %p;>]><r/>', '<!DOCTYPE r [<!ENTITY e "v">]><r a="&e"/>', '<r><![CDATA[x]></r>'
            ]
            for (const text of malformed) assert.ok(refused(text), JSON.stringify(text))
        })

        it('accepts what XML 1.0 allows', (): void => {
            const wellFormed: string[] = [
                '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<r/>', '<?xml version="1.1"?><r/>', '<!-- c --><?pi?><r/><!-- after -->\n',
                '<r a = "1" b=\'2\' ></r >', '<r>&lt;&gt;&amp;&apos;&quot;&#x10FFFF;&#9;</r>', '<r><![CDATA[]]>]]&gt;</r>', '<é:ñ x.y-z="1"/>',
                '<!DOCTYPE r PUBLIC "-//X//DTD X//EN" "x.dtd" [<!ELEMENT r (a|(b,c)*)+><!ELEMENT a EMPTY><!ELEMENT b ANY><!ELEMENT c (#PCDATA|a|b)*><!ATTLIST r id ID #REQUIRED e (x|y) "x" n NOTATION (q) #IMPLIED f CDATA #FIXED "v"><!NOTATION q PUBLIC "q"><!ENTITY % p "x">]><r id="i"/>',
                '<r>\r\n</r>'
            ]
            for (const text of wellFormed) assert.doesNotThrow((): unknown => XML.parse(text), JSON.stringify(text))
            assert.deepStrictEqual(XML.parse('<r>a\r\nb\rc</r>'), {r: 'a\nb\nc'})
        })

        it('gives the line and the column of an error', (): void => {
            assert.throws((): unknown => XML.parse('<r>\n  <a></b>\n</r>'), /line 2, column 10/)
        })
    })

    describe('parse: bytes', (): void => {
        it('decodes UTF-8, UTF-16 and ISO-8859-1 as the byte order mark, the first bytes or the declaration tell', (): void => {
            assert.deepStrictEqual(XML.parse(new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode('<r>é</r>')])), {r: 'é'})
            assert.deepStrictEqual(XML.parse(Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('<r>é</r>', 'utf16le')])), {r: 'é'})
            assert.deepStrictEqual(XML.parse(Buffer.from('<?xml version="1.0"?><r>é</r>', 'utf16le')), {r: 'é'})
            assert.deepStrictEqual(XML.parse(Buffer.concat([Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><r>'), Buffer.from([0xE9, 0x80]), Buffer.from('</r>')])), {r: 'é\u0080'})
        })

        it('refuses bytes that are not in their encoding, unsupported encodings and declarations contradicting the byte order mark', (): void => {
            assert.throws((): unknown => XML.parse(new Uint8Array([0x3C, 0x72, 0x3E, 0xE9, 0x3C, 0x2F, 0x72, 0x3E])), SyntaxError)
            assert.throws((): unknown => XML.parse(Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><r/>')), /Unsupported encoding/)
            assert.throws((): unknown => XML.parse(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><r/>')])), SyntaxError)
        })

        it('ignores the encoding declaration of a string', (): void => {
            assert.deepStrictEqual(XML.parse('<?xml version="1.0" encoding="UTF-16"?><r>é</r>'), {r: 'é'})
        })
    })

    describe('stringify', (): void => {
        const cases: [string, () => unknown, number | string | undefined, string][] = [
            ['a compact document with attributes, repeated elements and text', (): unknown => ({feed: {'@lang': 'en', title: 'News', entry: [{'@id': 1, '#text': 'A'}, {'@id': 2, '#text': 'B & C'}]}}), undefined, '<feed lang="en"><title>News</title><entry id="1">A</entry><entry id="2">B &amp; C</entry></feed>'],
            ['the same document indented', (): unknown => ({feed: {'@lang': 'en', title: 'News', entry: [{'@id': 1, '#text': 'A'}, {'@id': 2, '#text': 'B & C'}]}}), 2, '<feed lang="en">\n  <title>News</title>\n  <entry id="1">A</entry>\n  <entry id="2">B &amp; C</entry>\n</feed>'],
            ['escapes in text and attribute values', (): unknown => ({r: {'@a': 'x"y\tz\nw<&>', '#text': 'a<b>&c\r\n'}}), undefined, '<r a="x&quot;y&#x9;z&#xA;w&lt;&amp;&gt;">a&lt;b&gt;&amp;c&#xD;\n</r>'],
            ['empty elements from null, empty strings and empty objects', (): unknown => ({r: {a: null, b: '', c: {}, d: [null, 'x'], e: undefined}}), undefined, '<r><a/><b/><c/><d/><d>x</d></r>'],
            ['numbers, booleans, bigint values and dates as text', (): unknown => ({r: {n: 1.5, b: true, i: 10n, d: new Date(0)}}), undefined, '<r><n>1.5</n><b>true</b><i>10</i><d>1970-01-01T00:00:00.000Z</d></r>'],
            ['text content kept inline when indenting', (): unknown => ({r: {'#text': 'mixed', a: 1}}), 2, '<r>mixed<a>1</a></r>'],
            ['a node tree with comments and processing instructions', (): unknown => ({name: 'p', attributes: {class: 'x'}, children: ['a ', {comment: ' c '}, {target: 'pi', data: 'd'}, {name: 'b', children: ['x']}, {name: 'br'}]}), undefined, '<p class="x">a <!-- c --><?pi d?><b>x</b><br/></p>'],
            ['a node tree indented', (): unknown => ({name: 'list', children: [{name: 'item', children: ['a']}, {name: 'item', attributes: {n: 2}}]}), '\t', '<list>\n\t<item>a</item>\n\t<item n="2"/>\n</list>']
        ]
        for (const [title, value, space, expected] of cases) {
            it(`writes ${title}`, (): void => {
                assert.strictEqual(XML.stringify(value(), null, space), expected)
            })
        }

        it('refuses what XML cannot write', (): void => {
            assert.strictEqual(XML.stringify(undefined), undefined)
            for (const value of [[1], 'x', {}, {a: 1, b: 2}, {'@a': 1}, {a: [1]}, {'1bad': 1}, {r: {'#bad': 1}}, {r: '\u0000'}, {r: {a: [[1]]}}, {name: 'p', children: [{comment: 'a--b'}]}, {name: 'p', children: [{target: 'xml'}]}, {name: 'p', attributes: [1]}, {name: 'p', children: 'x'}]) {
                assert.throws((): unknown => XML.stringify(value), TypeError, JSON.stringify(value))
            }
            const cyclic: any = {r: {}}
            cyclic.r.self = cyclic.r
            assert.throws((): unknown => XML.stringify(cyclic), TypeError)
            assert.throws((): unknown => XML.stringify({r: 1}, null, 'x'), TypeError)
            assert.throws((): unknown => XML.stringify({r: 1}, ((key: string, value: unknown): unknown => value) as any), TypeError)
        })

        it('writes text read back as the same compact object and the same node tree', (): void => {
            let seed: number = 20261227
            const random = (): number => {
                seed = (seed + 0x6D2B79F5) | 0
                let t: number = Math.imul(seed ^ (seed >>> 15), 1 | seed)
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296
            }
            const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]
            const texts: string[] = ['', 'a', ' x ', 'a<b>&c', '"\'', 'é😀', 'line\nbreak', 'tab\t', 'cr\r']
            const node = (depth: number): any => ({
                name: pick(['a', 'b', 'x:y', 'é']),
                attributes: Object.fromEntries(Array.from({length: Math.floor(random() * 3)}, (): [string, string] => [pick(['k', 'm', 'x:z']), pick(texts)])),
                children: Array.from({length: Math.floor(random() * 4)}, (): unknown => depth < 3 && random() < 0.4 ? node(depth + 1) : random() < 0.15 ? {comment: pick([' c ', 'x'])} : random() < 0.1 ? {target: 'pi', data: pick(['', 'd'])} : pick(texts.filter((text: string): boolean => text !== '')))
            })
            for (let round: number = 0; round < 1000; round++) {
                const tree: any = node(0)
                const text: string = XML.stringify(tree)!
                const merged: any = XML.parse(text, {compact: false})
                assert.deepStrictEqual(XML.parse(XML.stringify(merged)!, {compact: false}), merged)
                const compact: any = XML.parse(text)
                assert.deepStrictEqual(XML.parse(XML.stringify(compact)!), compact)
                assert.deepStrictEqual(XML.parse(XML.stringify(compact, null, 2)!), compact)
            }
        })
    })
})
