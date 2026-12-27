// The unit tests of the packages of the workspace, run on the packages built (npm run build first): their test:unit:dist
// scripts (test:unit compiles the package, then runs it). The packages a change affects are the ones whose files changed
// (not their Markdown, their doc directories, nor the fields of their manifests that describe them or that a release
// rewrites: the versions) and the packages depending on them, through any field of their manifests, until none is
// added. The release (scripts/publishing/release.mjs) and the test workflow
// (.github/workflows/test.yml) select their packages here.
//
// Run: node scripts/testing/packages.mjs affected --base <commit>    the packages affected since a commit, for the
//                                                                     outputs of a step of GitHub Actions
//      node scripts/testing/packages.mjs test --all | <package>...   runs the unit tests, in the order of the dependencies
//      node scripts/testing/packages.mjs addons <package>...         builds the native addons of the packages and of
//                                                                     the packages of the workspace they depend on
//      node scripts/testing/packages.mjs externals                   runs the install scripts of the dependencies
//                                                                     outside the workspace (after npm install
//                                                                     --ignore-scripts)

import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
//The fields of the manifests naming the other packages of the workspace
const FIELDS = ['dependencies', 'peerDependencies', 'devDependencies', 'optionalDependencies']
//The files of a package that no test reads
const UNTESTED = [/\.md$/, /(^|\/)doc\//]
//The files out of the packages building them all: their changes affect them all
const BUILD = [/^scripts\/package-build\//]
//The fields of a manifest no test reads: what describes the package, and its version
const DESCRIPTIVE = ['version', 'description', 'keywords', 'homepage', 'bugs', 'author', 'contributors', 'repository', 'license', 'funding']
//The script running the unit tests of a package built
const TEST = 'test:unit:dist'
//The script building the native addon of a package
const ADDON = 'build:native'

/**
 * The packages of the workspace: their directory and their manifest
 */
export function workspacePackages() {
    return readdirSync(path.join(ROOT, 'packages'))
        .filter((directory) => existsSync(path.join(ROOT, 'packages', directory, 'package.json')))
        .map((directory) => ({directory: directory, manifest: JSON.parse(readFileSync(path.join(ROOT, 'packages', directory, 'package.json'), 'utf8'))}))
}

/**
 * The names of the packages of the workspace a package depends on, through any field of its manifest
 * @param packages
 * @param manifest
 */
function dependenciesOf(packages, manifest) {
    const names = new Set(packages.map((entry) => entry.manifest.name))
    return FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {})).filter((name) => names.has(name))
}

/**
 * Whether a manifest changed between a commit and HEAD in what the tests read: not the fields describing the package,
 * nor its version and the versions of the packages of the workspace it depends on (a release rewrites them)
 * @param packages
 * @param file
 * @param base the commit
 */
function manifestChanged(packages, file, base) {
    const names = new Set(packages.map(({manifest}) => manifest.name))
    const tested = (manifest) => Object.fromEntries(Object.entries(manifest)
        .filter(([field]) => !DESCRIPTIVE.includes(field))
        .map(([field, value]) => [field, FIELDS.includes(field) ? Object.fromEntries(Object.entries(value).filter(([name]) => !names.has(name))) : value]))
    try {
        const [before, after] = [base, 'HEAD'].map((commit) => JSON.parse(execFileSync('git', ['show', `${commit}:${file}`], {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']})))
        return JSON.stringify(tested(before)) !== JSON.stringify(tested(after))
    } catch {
        return true
    }
}

/**
 * The names of the packages whose files changed between a commit and HEAD, the files no test reads apart
 * @param packages
 * @param base the commit
 */
export function changedPackages(packages, base) {
    const changed = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean)
    if (changed.some((file) => BUILD.some((pattern) => pattern.test(file)))) return new Set(packages.map(({manifest}) => manifest.name))
    return new Set(packages
        .filter(({directory}) => changed.some((file) => {
            const prefix = `packages/${directory}/`
            if (!file.startsWith(prefix) || UNTESTED.some((pattern) => pattern.test(file.slice(prefix.length)))) return false
            return file !== `${prefix}package.json` || manifestChanged(packages, file, base)
        }))
        .map(({manifest}) => manifest.name))
}

/**
 * Packages and the ones depending on them, until none is added
 * @param packages
 * @param names
 */
export function withDependents(packages, names) {
    const selected = new Set(names)
    for (let added = true; added;) {
        added = false
        for (const {manifest} of packages) {
            if (selected.has(manifest.name) || !dependenciesOf(packages, manifest).some((name) => selected.has(name))) continue
            selected.add(manifest.name)
            added = true
        }
    }
    return selected
}

/**
 * The packages in the order of their dependencies (a package after the ones it depends on), by name otherwise
 * @param packages
 */
function ordered(packages) {
    const remaining = [...packages].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
    const done = new Set()
    const result = []
    while (remaining.length) {
        const index = remaining.findIndex(({manifest}) => dependenciesOf(packages, manifest).every((name) => done.has(name) || name === manifest.name))
        //A cycle: the first one of the others
        const [next] = remaining.splice(Math.max(index, 0), 1)
        done.add(next.manifest.name)
        result.push(next)
    }
    return result
}

/**
 * The names of the packages having unit tests, all of them or the ones selected, in the order of their dependencies
 * @param packages
 * @param names the packages selected, all of them when not given
 */
export function testedPackages(packages, names) {
    return ordered(packages).filter(({manifest}) => manifest.scripts?.[TEST] && (!names || names.has(manifest.name))).map(({manifest}) => manifest.name)
}

/**
 * The names of the packages having a native addon among packages and the packages of the workspace they depend on, in
 * the order of their dependencies
 * @param packages
 * @param names
 */
export function addonPackages(packages, names) {
    const selected = new Set(names)
    for (let added = true; added;) {
        added = false
        for (const {manifest} of packages) {
            if (!selected.has(manifest.name)) continue
            for (const name of dependenciesOf(packages, manifest)) {
                if (selected.has(name)) continue
                selected.add(name)
                added = true
            }
        }
    }
    return ordered(packages).filter(({manifest}) => manifest.scripts?.[ADDON] && selected.has(manifest.name)).map(({manifest}) => manifest.name)
}

/**
 * The commit the changes are counted from: the one given when HEAD descends from it, else the commit HEAD and the main
 * branch of the remote share (a new branch, whose push names no previous commit, or a branch pushed by force)
 * @param base
 */
function baseCommit(base) {
    const descends = base && !/^0+$/.test(base) && spawnSync('git', ['merge-base', '--is-ancestor', base, 'HEAD'], {cwd: ROOT}).status === 0
    return descends ? base : execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], {cwd: ROOT, encoding: 'utf8'}).trim()
}

/**
 * Run npm, its output shown or returned; on Windows through the shell (npm is a batch file there), the arguments quoted
 * @param args
 * @param output whether the output is returned rather than shown
 * @returns The status, or the output.
 */
function npm(args, output = false) {
    const windows = process.platform === 'win32'
    const given = windows ? args.map((arg) => /^[\w@/.:-]+$/.test(arg) ? arg : `"${arg}"`) : args
    if (output) return execFileSync('npm', given, {cwd: ROOT, encoding: 'utf8', shell: windows})
    return spawnSync('npm', given, {cwd: ROOT, stdio: 'inherit', shell: windows}).status
}

/**
 * Run an npm script in packages, one after the other; the failures are counted, not stopping the others
 * @param script
 * @param names
 * @returns The names of the packages whose script failed.
 */
function runScript(script, names) {
    const failed = []
    for (const name of names) {
        console.log(`\n› npm run ${script} -w ${name}`)
        if (npm(['run', script, '-w', name]) !== 0) failed.push(name)
    }
    return failed
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const [command, ...args] = process.argv.slice(2)
    const packages = workspacePackages()
    if (command === 'affected') {
        const given = args[args.indexOf('--base') + 1]
        const base = baseCommit(args.includes('--base') ? given : undefined)
        const affected = withDependents(packages, changedPackages(packages, base))
        const tested = testedPackages(packages, affected)
        const addons = addonPackages(packages, tested)
        console.error(`Changes since ${base}: ${tested.length} packages tested (${tested.join(', ') || 'none'}), ${addons.length} addons built (${addons.join(', ') || 'none'})`)
        console.log(`packages=${JSON.stringify(tested)}`)
        console.log(`addons=${JSON.stringify(addons)}`)
    } else if (command === 'test') {
        const names = args.includes('--all') ? testedPackages(packages) : testedPackages(packages, new Set(args))
        const failed = runScript(TEST, names)
        console.log(`\n${names.length - failed.length} of ${names.length} packages passed their unit tests${failed.length ? `; failed: ${failed.join(', ')}` : ''}`)
        process.exit(failed.length ? 1 : 0)
    } else if (command === 'addons') {
        const failed = runScript(ADDON, addonPackages(packages, new Set(args)))
        if (failed.length) throw new Error(`The addons of ${failed.join(', ')} could not be built`)
    } else if (command === 'externals') {
        //The dependencies outside the workspace whose install scripts fetch or build their binaries (better-sqlite3,
        //koffi…): a failure is a warning, the tests needing the binary failing with their own message
        const found = JSON.parse(npm(['query', ':attr(scripts, [install]), :attr(scripts, [postinstall])'], true))
        const names = [...new Set(found.filter(({location}) => location?.startsWith('node_modules/')).map(({name}) => name))]
        for (const name of names) {
            console.log(`\n› npm rebuild ${name}`)
            if (npm(['rebuild', name]) !== 0) console.log(`::warning::The install scripts of ${name} failed`)
        }
    } else {
        throw new Error('Run: node scripts/testing/packages.mjs affected --base <commit> | test --all | test <package>... | addons <package>... | externals')
    }
}
