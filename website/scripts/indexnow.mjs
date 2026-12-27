//The pages of the built website that changed since the deployed one, written to a file as the body of an IndexNow
//submission (one line of JSON; no file when no page changed), for the search engines that take it (Bing, Yandex,
//Naver…): the pages added, the pages removed, and the pages whose date in the sitemap changed (the date of the last
//commit of the file a page comes from). The website workflow submits it once the website is deployed.
//
//  node scripts/indexnow.mjs <file>     after `npm run build`
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../src/.vitepress/dist')
const SITE = 'https://lakutata.com'
const HOST = 'lakutata.com'
//The key of the website for IndexNow: the file src/public/<key>.txt holds it, by which the search engines check that
//the submissions come from the website
const KEY = '87c6c1a5933b29fedba3706d12484663'
//The most addresses a submission takes
const LIMIT = 10000

/**
 * The pages of a sitemap and their dates
 * @param xml The sitemap.
 * @returns The date of each page (an empty text for a page without one), by its address.
 */
function pages(xml) {
    const dates = new Map()
    for (const [, entry] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
        const address = entry.match(/<loc>([^<]*)<\/loc>/)?.[1]
        if (address) dates.set(address.replace(/&amp;/g, '&'), entry.match(/<lastmod>([^<]*)<\/lastmod>/)?.[1] ?? '')
    }
    return dates
}

const output = process.argv[2]
if (!output) throw new Error('Usage: node scripts/indexnow.mjs <file>')
rmSync(output, {force: true})
const keyFile = join(DIST, `${KEY}.txt`)
if (!existsSync(keyFile) || readFileSync(keyFile, 'utf8').trim() !== KEY) throw new Error(`The built website has no IndexNow key file ${KEY}.txt holding its key`)
const built = pages(readFileSync(join(DIST, 'sitemap.xml'), 'utf8'))
let deployed
try {
    const response = await fetch(`${SITE}/sitemap.xml`, {signal: AbortSignal.timeout(60000)})
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    deployed = pages(await response.text())
} catch (error) {
    //Without the pages of the deployed website, nothing is submitted rather than every page
    console.log(`::warning::The sitemap of the deployed website could not be read (${error.message}): no page is submitted to IndexNow`)
    process.exit(0)
}
const changed = [
    ...[...built].filter(([address, date]) => deployed.get(address) !== date).map(([address]) => address),
    ...[...deployed.keys()].filter((address) => !built.has(address))
]
console.log(`IndexNow: ${changed.length} pages changed since the deployed website`)
if (changed.length) writeFileSync(output, JSON.stringify({host: HOST, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: changed.slice(0, LIMIT)}))
