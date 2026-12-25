import {accessSync, constants, statSync} from 'node:fs'
import path from 'node:path'

/**
 * Options for {@link which}
 */
export type WhichOptions = {
    /**
     * The directories to search, separated as in the platform's `PATH` (`:`, or `;` on Windows).
     * @default process.env.PATH
     */
    PATH?: string
    /**
     * The directory from which the relative directories of `PATH`, and a command with a path, are resolved.
     * @default process.cwd()
     */
    cwd?: string
    /**
     * Windows: the extensions tried for the command, separated by `;`. A command that already ends in one of them is
     * tried as is first.
     * @default process.env.PATHEXT, else '.COM;.EXE;.BAT;.CMD'
     */
    PATHEXT?: string
}

/**
 * Whether a file is a program the platform can run: an executable regular file (a link followed), or on Windows a
 * regular file
 * @param file
 */
function isProgram(file: string): boolean {
    try {
        if (!statSync(file).isFile()) return false
        if (process.platform !== 'win32') accessSync(file, constants.X_OK)
        return true
    } catch {
        return false
    }
}

/**
 * The files a command may be in a directory: on Windows, with each extension of PATHEXT (the command itself first when
 * it has one of them)
 * @param base the command, joined to its directory
 * @param extensions
 */
function candidatesOf(base: string, extensions: string[]): string[] {
    if (process.platform !== 'win32') return [base]
    const extension: string = path.extname(base).toLowerCase()
    const withExtensions: string[] = extensions.map((candidate: string): string => `${base}${candidate}`)
    return extension && extensions.some((candidate: string): boolean => candidate.toLowerCase() === extension) ? [base, ...withExtensions] : withExtensions
}

/**
 * Find the program a command runs, as a shell finds it: the first executable file with that name in the directories
 * of `PATH`, in order (on Windows, with the extensions of `PATHEXT`). A command with a path (`./bin/tool`,
 * `/usr/bin/env`) is checked as given, resolved from `cwd`. Relative directories in `PATH` are resolved from `cwd`,
 * and empty entries are skipped. A link is followed to check its target, but the link's own path is returned.
 * @param command The name of the program, or its path.
 * @param options The directories to search and the directory to resolve from (see `WhichOptions`).
 * @returns The absolute path of the program, or `null` when none is found.
 * @example
 * ```typescript
 * import {which} from 'lakutata/utils'
 *
 * const git: string | null = which('git')
 * console.log(git ?? 'git is not installed')
 * ```
 */
export function which(command: string, options: WhichOptions = {}): string | null {
    if (typeof command !== 'string' || !command.length) return null
    //Not Bun.which in the executables compiled by Bun: it joins the paths without normalizing them (bin/./tool)
    const cwd: string = path.resolve(options.cwd ?? process.cwd())
    const extensions: string[] = (options.PATHEXT ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    const hasPath: boolean = command.includes('/') || (process.platform === 'win32' && command.includes('\\'))
    if (hasPath) return candidatesOf(path.resolve(cwd, command), extensions).find(isProgram) ?? null
    for (const directory of (options.PATH ?? process.env.PATH ?? '').split(path.delimiter)) {
        if (!directory.length) continue
        const found: string | undefined = candidatesOf(path.resolve(cwd, directory, command), extensions).find(isProgram)
        if (found) return found
    }
    return null
}
