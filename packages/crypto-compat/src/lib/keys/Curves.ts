import {ed448, x448} from '../../vendor/noble-curves/ed448.js'
import {secp256k1} from '../../vendor/noble-curves/secp256k1.js'
import {brainpoolP256r1, brainpoolP384r1, brainpoolP512r1} from '../../vendor/noble-curves/misc.js'
import {type ECDSA} from '../../vendor/noble-curves/abstract/weierstrass.js'
import {type CurveOperations, CURVES, type JsCurve} from './KeyFormats.js'

/**
 * The curves of noble by their names in Node.js
 */
export const WEIERSTRASS: Record<JsCurve, ECDSA> = {
    secp256k1: secp256k1,
    brainpoolP256r1: brainpoolP256r1,
    brainpoolP384r1: brainpoolP384r1,
    brainpoolP512r1: brainpoolP512r1
}

export {ed448, x448}

/**
 * The checks and the derivations of the key formats, on the curves of noble
 */
export const CURVE_OPERATIONS: CurveOperations = {
    validPoint(curve: JsCurve, point: Uint8Array): boolean {
        return WEIERSTRASS[curve].utils.isValidPublicKey(point)
    },
    publicKeyOf(kind: 'ed448' | 'x448' | 'ec', privateKey: Uint8Array, curve?: JsCurve): Uint8Array {
        if (kind === 'ed448') return ed448.getPublicKey(privateKey)
        if (kind === 'x448') return x448.getPublicKey(privateKey)
        return WEIERSTRASS[curve!].getPublicKey(privateKey, false)
    },
    validScalar(curve: JsCurve, scalar: Uint8Array): boolean {
        return scalar.length === CURVES[curve].size && WEIERSTRASS[curve].utils.isValidSecretKey(scalar)
    }
}
