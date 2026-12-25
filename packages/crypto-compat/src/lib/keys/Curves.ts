import {ed448, x448} from '../../vendor/noble-curves/ed448.js'
import {secp256k1} from '../../vendor/noble-curves/secp256k1.js'
import {brainpoolP256r1, brainpoolP384r1, brainpoolP512r1} from '../../vendor/noble-curves/misc.js'
import {type ECDSA, ecdsa, weierstrass} from '../../vendor/noble-curves/abstract/weierstrass.js'
import {sha224, sha256, sha384, sha512} from '../../vendor/noble-hashes/sha2.js'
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
 * A curve of NIST the runtime has (FIPS 186-4, D.1.2): for the signatures of a digest it lacks (SM3) with its keys,
 * the ECDSA of noble with a hash of its size for the deterministic nonces
 * @param parameters p, a, b, n, Gx, Gy in hex
 * @param hash
 */
function nist(parameters: string[], hash: Parameters<typeof ecdsa>[1]): ECDSA {
    const [p, a, b, n, Gx, Gy] = parameters.map((hex: string): bigint => BigInt(`0x${hex}`))
    return ecdsa(weierstrass({p: p, a: a, b: b, n: n, h: BigInt(1), Gx: Gx, Gy: Gy}), hash)
}

/**
 * The curves of NIST of the runtime, by their names in Node.js, made when first used
 */
const NIST_PARAMETERS: Record<string, [string[], Parameters<typeof ecdsa>[1]]> = {
    secp224r1: [[
        'ffffffffffffffffffffffffffffffff000000000000000000000001', 'fffffffffffffffffffffffffffffffefffffffffffffffffffffffe',
        'b4050a850c04b3abf54132565044b0b7d7bfd8ba270b39432355ffb4', 'ffffffffffffffffffffffffffff16a2e0b8f03e13dd29455c5c2a3d',
        'b70e0cbd6bb4bf7f321390b94a03c1d356c21122343280d6115c1d21', 'bd376388b5f723fb4c22dfe6cd4375a05a07476444d5819985007e34'
    ], sha224],
    prime256v1: [[
        'ffffffff00000001000000000000000000000000ffffffffffffffffffffffff', 'ffffffff00000001000000000000000000000000fffffffffffffffffffffffc',
        '5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b', 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551',
        '6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', '4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'
    ], sha256],
    secp384r1: [[
        'fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff',
        'fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000fffffffc',
        'b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef',
        'ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973',
        'aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7',
        '3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f'
    ], sha384],
    secp521r1: [[
        '01ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
        '01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffc',
        '0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00',
        '01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409',
        '00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66',
        '011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650'
    ], sha512]
}

const NIST_CURVES: Map<string, ECDSA> = new Map()

/**
 * The ECDSA of a curve of NIST of the runtime, by its name in Node.js (prime256v1…); undefined for another
 * @param name
 */
export function nistCurve(name: string | undefined): ECDSA | undefined {
    const parameters = name ? NIST_PARAMETERS[name] : undefined
    if (!parameters) return undefined
    let curve: ECDSA | undefined = NIST_CURVES.get(name!)
    if (!curve) NIST_CURVES.set(name!, curve = nist(...parameters))
    return curve
}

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
