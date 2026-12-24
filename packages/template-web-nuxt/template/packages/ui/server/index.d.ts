import type {IncomingMessage, ServerResponse} from 'node:http'

/**
 * The handler of the pages: given as the fallback of the express adapter, the paths of the actions are not given to it
 */
export type UIHandler = (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => void

/**
 * The Nuxt application of the ui package, served by the service: its build of Nitro is bundled with the application
 * packed. Until it is built (in development, nuxt dev serves the pages), the requests go to the next handler
 */
export default function renderUI(): UIHandler
