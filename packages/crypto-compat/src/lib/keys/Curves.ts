import {ed448, x448} from '../../vendor/noble-curves/ed448.js'
import {secp256k1} from '../../vendor/noble-curves/secp256k1.js'
import {brainpoolP256r1, brainpoolP384r1, brainpoolP512r1} from '../../vendor/noble-curves/misc.js'
import {type ECDSA, ecdsa, weierstrass} from '../../vendor/noble-curves/abstract/weierstrass.js'
import {sm3} from '../hashes/Sm3.js'
import {type CurveOperations, CURVES, type JsCurve} from './KeyFormats.js'

/**
 * The curve SM2 (GB/T 32918.5-2017), its ECDSA with SM3 (the hash of its deterministic nonces)
 */
const sm2: ECDSA = ecdsa(weierstrass({
    p: BigInt('0xfffffffeffffffffffffffffffffffffffffffff00000000ffffffffffffffff'),
    n: BigInt('0xfffffffeffffffffffffffffffffffff7203df6b21c6052b53bbf40939d54123'),
    h: BigInt(1),
    a: BigInt('0xfffffffeffffffffffffffffffffffffffffffff00000000fffffffffffffffc'),
    b: BigInt('0x28e9fa9e9d9f5e344d5a9e4bcf6509a7f39789f515ab8f92ddbcbd414d940e93'),
    Gx: BigInt('0x32c4ae2c1f1981195f9904466a39c9948fe30bbff2660be1715a4589334c74c7'),
    Gy: BigInt('0xbc3736a2f4f6779c59bdcee36b692153d0a9877cc62a474002df32e52139f0a0')
}), sm3)

/**
 * The curves of noble by their names in Node.js
 */
export const WEIERSTRASS: Record<JsCurve, ECDSA> = {
    secp256k1: secp256k1,
    brainpoolP256r1: brainpoolP256r1,
    brainpoolP384r1: brainpoolP384r1,
    brainpoolP512r1: brainpoolP512r1,
    SM2: sm2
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
