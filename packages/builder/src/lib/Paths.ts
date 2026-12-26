import path from 'node:path'

/**
 * Whether a path is a directory or in it: its path from the directory does not go up (..), and is not absolute (on
 * another drive of Windows, path.relative gives the path itself)
 * @param directory
 * @param file
 */
export function isWithin(directory: string, file: string): boolean {
    const relative: string = path.relative(directory, file)
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/**
 * The path of a file from a directory, "/" separated: the messages of the builder name the files of the application
 * alike on every system
 * @param directory
 * @param file
 */
export function relativeName(directory: string, file: string): string {
    return path.relative(directory, file).split(path.sep).join('/')
}
