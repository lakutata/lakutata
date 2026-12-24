/**
 * The Nuxt application of the ui package, served by the service. Its build of Nitro (preset node-listener) is imported
 * by its path from this module, so the application packed (lakutata package exe) carries it with its own code, compiled
 * into machine code with --compile; the files of its pages are inlined in it (serveStatic of nuxt.config.ts). Until the
 * build exists (in development, nuxt dev serves the pages), the requests go to the next handler
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, next: (error?: unknown) => void) => void}
 */
export default function renderUI() {
    const loaded = import('../.output/server/index.mjs').then((module) => module.listener, (error) => {
        //Not built yet: the entry of the build is missing (any other error is the one of the build)
        if (error?.code === 'ERR_MODULE_NOT_FOUND' && /[\\/]\.output[\\/]server[\\/]index\.mjs'/.test(String(error.message))) return undefined
        throw error
    })
    return (request, response, next) => {
        loaded.then((listener) => listener ? listener(request, response) : next()).catch(next)
    }
}
