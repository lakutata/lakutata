//The service serves the build of Nitro as a request listener (renderUI); in development, nuxt dev gives /api to the service
export default defineNuxtConfig({
    compatibilityDate: '2026-09-01',
    nitro: {
        preset: 'node-listener',
        //The files of the pages (/_nuxt, public) served by the listener too, inlined in the build of the server: it is
        //bundled with the application packed, without the directory of the files next to it (the preset serves none by
        //default)
        serveStatic: 'inline',
        devProxy: {
            '/api': {target: `http://127.0.0.1:${process.env.PORT ?? 8080}/api`, changeOrigin: true}
        }
    }
})
