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
 * A curve of its parameters (of NIST, FIPS 186-4, D.1.2, for the signatures of a digest the runtime lacks with its
 * keys; of RFC 5639), the ECDSA of noble with a hash of its size for the deterministic nonces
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
 * The brainpool curves noble does not define (RFC 5639: the r1 curves of 224 and 320 bits, the t1 curves, their A the
 * prime minus 3), as p, a, b, n, Gx, Gy in hex, with the hash of their deterministic nonces; made when first used
 */
const BRAINPOOL_PARAMETERS: Record<string, [string[], Parameters<typeof ecdsa>[1]]> = {
    brainpoolP224r1: [[
        'd7c134aa264366862a18302575d1d787b09f075797da89f57ec8c0ff', '68a5e62ca9ce6c1c299803a6c1530b514e182ad8b0042a59cad29f43',
        '2580f63ccfe44138870713b1a92369e33e2135d266dbb372386c400b', 'd7c134aa264366862a18302575d0fb98d116bc4b6ddebca3a5a7939f',
        '0d9029ad2c7e5cf4340823b2a87dc68c9e4ce3174c1e6efdee12c07d', '58aa56f772c0726f24c6b89e4ecdac24354b9e99caa3f6d3761402cd'
    ], sha224],
    brainpoolP224t1: [[
        'd7c134aa264366862a18302575d1d787b09f075797da89f57ec8c0ff', 'd7c134aa264366862a18302575d1d787b09f075797da89f57ec8c0fc',
        '4b337d934104cd7bef271bf60ced1ed20da14c08b3bb64f18a60888d', 'd7c134aa264366862a18302575d0fb98d116bc4b6ddebca3a5a7939f',
        '6ab1e344ce25ff3896424e7ffe14762ecb49f8928ac0c76029b4d580', '0374e9f5143e568cd23f3f4d7c0d4b1e41c8cc0d1c6abd5f1a46db4c'
    ], sha224],
    brainpoolP256t1: [[
        'a9fb57dba1eea9bc3e660a909d838d726e3bf623d52620282013481d1f6e5377', 'a9fb57dba1eea9bc3e660a909d838d726e3bf623d52620282013481d1f6e5374',
        '662c61c430d84ea4fe66a7733d0b76b7bf93ebc4af2f49256ae58101fee92b04', 'a9fb57dba1eea9bc3e660a909d838d718c397aa3b561a6f7901e0e82974856a7',
        'a3e8eb3cc1cfe7b7732213b23a656149afa142c47aafbc2b79a191562e1305f4', '2d996c823439c56d7f7b22e14644417e69bcb6de39d027001dabe8f35b25c9be'
    ], sha256],
    brainpoolP320r1: [[
        'd35e472036bc4fb7e13c785ed201e065f98fcfa6f6f40def4f92b9ec7893ec28fcd412b1f1b32e27', '3ee30b568fbab0f883ccebd46d3f3bb8a2a73513f5eb79da66190eb085ffa9f492f375a97d860eb4',
        '520883949dfdbc42d3ad198640688a6fe13f41349554b49acc31dccd884539816f5eb4ac8fb1f1a6', 'd35e472036bc4fb7e13c785ed201e065f98fcfa5b68f12a32d482ec7ee8658e98691555b44c59311',
        '43bd7e9afb53d8b85289bcc48ee5bfe6f20137d10a087eb6e7871e2a10a599c710af8d0d39e20611', '14fdd05545ec1cc8ab4093247f77275e0743ffed117182eaa9c77877aaac6ac7d35245d1692e8ee1'
    ], sha384],
    brainpoolP320t1: [[
        'd35e472036bc4fb7e13c785ed201e065f98fcfa6f6f40def4f92b9ec7893ec28fcd412b1f1b32e27', 'd35e472036bc4fb7e13c785ed201e065f98fcfa6f6f40def4f92b9ec7893ec28fcd412b1f1b32e24',
        'a7f561e038eb1ed560b3d147db782013064c19f27ed27c6780aaf77fb8a547ceb5b4fef422340353', 'd35e472036bc4fb7e13c785ed201e065f98fcfa5b68f12a32d482ec7ee8658e98691555b44c59311',
        '925be9fb01afc6fb4d3e7d4990010f813408ab106c4f09cb7ee07868cc136fff3357f624a21bed52', '63ba3a7a27483ebf6671dbef7abb30ebee084e58a0b077ad42a5a0989d1ee71b1b9bc0455fb0d2c3'
    ], sha384],
    brainpoolP384t1: [[
        '8cb91e82a3386d280f5d6f7e50e641df152f7109ed5456b412b1da197fb71123acd3a729901d1a71874700133107ec53', '8cb91e82a3386d280f5d6f7e50e641df152f7109ed5456b412b1da197fb71123acd3a729901d1a71874700133107ec50',
        '7f519eada7bda81bd826dba647910f8c4b9346ed8ccdc64e4b1abd11756dce1d2074aa263b88805ced70355a33b471ee', '8cb91e82a3386d280f5d6f7e50e641df152f7109ed5456b31f166e6cac0425a7cf3ab6af6b7fc3103b883202e9046565',
        '18de98b02db9a306f2afcd7235f72a819b80ab12ebd653172476fecd462aabffc4ff191b946a5f54d8d0aa2f418808cc', '25ab056962d30651a114afd2755ad336747f93475b7a1fca3b88f2b6a208ccfe469408584dc2b2912675bf5b9e582928'
    ], sha384],
    brainpoolP512t1: [[
        'aadd9db8dbe9c48b3fd4e6ae33c9fc07cb308db3b3c9d20ed6639cca703308717d4d9b009bc66842aecda12ae6a380e62881ff2f2d82c68528aa6056583a48f3', 'aadd9db8dbe9c48b3fd4e6ae33c9fc07cb308db3b3c9d20ed6639cca703308717d4d9b009bc66842aecda12ae6a380e62881ff2f2d82c68528aa6056583a48f0',
        '7cbbbcf9441cfab76e1890e46884eae321f70c0bcb4981527897504bec3e36a62bcdfa2304976540f6450085f2dae145c22553b465763689180ea2571867423e', 'aadd9db8dbe9c48b3fd4e6ae33c9fc07cb308db3b3c9d20ed6639cca70330870553e5c414ca92619418661197fac10471db1d381085ddaddb58796829ca90069',
        '640ece5c12788717b9c1ba06cbc2a6feba85842458c56dde9db1758d39c0313d82ba51735cdb3ea499aa77a7d6943a64f7a3f25fe26f06b51baa2696fa9035da', '5b534bd595f5af0fa2c892376c84ace1bb4e3019b71634c01131159cae03cee9d9932184beef216bd71df2dadf86a627306ecff96dbb8bace198b61e00f8b332'
    ], sha512]
}

const BRAINPOOL_CURVES: Map<string, ECDSA> = new Map()

/**
 * A brainpool curve of RFC 5639 noble does not define, made when first used
 * @param name
 */
function brainpool(name: string): ECDSA {
    let curve: ECDSA | undefined = BRAINPOOL_CURVES.get(name)
    if (!curve) BRAINPOOL_CURVES.set(name, curve = nist(...BRAINPOOL_PARAMETERS[name]))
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
} as Record<JsCurve, ECDSA>
for (const name of Object.keys(BRAINPOOL_PARAMETERS)) Object.defineProperty(WEIERSTRASS, name, {get: (): ECDSA => brainpool(name), enumerable: true})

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
