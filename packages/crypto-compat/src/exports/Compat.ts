/**
 * node:crypto with the algorithms of the package where the runtime lacks them, for libraries: compatCrypto() alone,
 * without loading the ciphers and the keys before they are needed
 */
export {compatCrypto, type CompatCrypto} from '../lib/Compat.js'
