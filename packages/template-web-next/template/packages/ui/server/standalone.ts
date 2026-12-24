import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

/**
 * Complete the standalone build of next (.next/standalone, output: 'standalone') with the files it leaves out (the ones of
 * .next/static and public, the libraries of the addon of sharp), and write where the application is in it (ui.json): it is
 * the one the application packed serves (lakutata.resources of the app package)
 */
const ui: string = fileURLToPath(new URL('../../', import.meta.url))

/**
 * Copy a directory, file by file: the copies of cpSync are written before their mode is given, which the directories
 * shared with the containers (Docker Desktop) refuse to their root
 * @param from
 * @param to
 */
function copyDirectory(from: string, to: string): void {
    if (!statSync(from).isDirectory()) return copyFileSync(from, to)
    mkdirSync(to, {recursive: true})
    for (const entry of readdirSync(from)) copyDirectory(path.join(from, entry), path.join(to, entry))
}

/**
 * Copy the files of a directory which another one does not have (its own ones are kept)
 * @param from
 * @param to
 */
function copyMissing(from: string, to: string): void {
    if (!statSync(from).isDirectory()) {
        if (!existsSync(to)) copyFileSync(from, to)
        return
    }
    mkdirSync(to, {recursive: true})
    for (const entry of readdirSync(from)) copyMissing(path.join(from, entry), path.join(to, entry))
}

const standalone: string = path.join(ui, '.next', 'standalone')
//The path of the application from the root of the files traced (the one of the workspace)
const {relativeAppDir} = JSON.parse(readFileSync(path.join(ui, '.next', 'required-server-files.json'), 'utf8')) as { relativeAppDir: string }
const application: string = path.join(standalone, relativeAppDir)
copyDirectory(path.join(ui, '.next', 'static'), path.join(application, '.next', 'static'))
if (existsSync(path.join(ui, 'public'))) copyDirectory(path.join(ui, 'public'), path.join(application, 'public'))
//The packages of the addon of sharp (@img), which optimizes the images, whole: the trace of next takes the addon only, not
//the libraries next to it which it loads (its DLLs on Windows)
const images: string = path.join(standalone, 'node_modules', '@img')
if (existsSync(images)) {
    const lookup: string[] = createRequire(path.join(ui, 'package.json')).resolve.paths('sharp') ?? []
    for (const name of readdirSync(images)) {
        const source: string | undefined = lookup.map((directory: string): string => path.join(directory, '@img', name)).find((directory: string): boolean => existsSync(directory))
        if (source) copyMissing(source, path.join(images, name))
    }
}
writeFileSync(path.join(standalone, 'ui.json'), JSON.stringify({dir: relativeAppDir}))
