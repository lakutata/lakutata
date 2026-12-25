/**
 * SM3 (GB/T 32905-2016, the hash of the Chinese commercial cryptography), on the Merkle–Damgård base of
 * @noble/hashes: its compression follows the standard and the one of sm-crypto-v2 2.0.2 (MIT, see
 * THIRD_PARTY_NOTICES.md)
 */
import {HashMD} from '../../vendor/noble-hashes/_md.js'
import {type CHash, createHasher, rotl} from '../../vendor/noble-hashes/utils.js'

/**
 * The initial value of SM3
 */
const SM3_IV: Uint32Array = Uint32Array.from([0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e])

/**
 * The constants of the rounds, rotated by the number of the round (T_j <<< j)
 */
const ROUND_CONSTANTS: Uint32Array = Uint32Array.from({length: 64}, (_: unknown, round: number): number => rotl(round < 16 ? 0x79cc4519 : 0x7a879d8a, round % 32))

/**
 * The expanded message of a block (W_0 … W_67), shared by the instances
 */
const EXPANDED: Uint32Array = new Uint32Array(68)

/**
 * The hash SM3: blocks of 64 bytes, a digest of 32 bytes, big-endian
 */
export class Sm3 extends HashMD<Sm3> {

    /**
     * The chaining value (A … H)
     */
    protected S: Int32Array

    constructor() {
        super(64, 32, 8, false)
        this.S = new Int32Array(SM3_IV.buffer.slice(0))
    }

    protected get(): number[] {
        return this.S as unknown as number[]
    }

    public _cloneInto(to?: Sm3): Sm3 {
        (to ||= new Sm3()).S.set(this.S)
        return this._cloneIntoMeta(to)
    }

    protected process(view: DataView, offset: number): void {
        const W: Uint32Array = EXPANDED
        for (let i: number = 0; i < 16; i++, offset += 4) W[i] = view.getUint32(offset, false)
        for (let i: number = 16; i < 68; i++) {
            const x: number = W[i - 16] ^ W[i - 9] ^ rotl(W[i - 3], 15)
            W[i] = x ^ rotl(x, 15) ^ rotl(x, 23) ^ rotl(W[i - 13], 7) ^ W[i - 6]
        }
        const S: Int32Array = this.S
        let A: number = S[0], B: number = S[1], C: number = S[2], D: number = S[3], E: number = S[4], F: number = S[5], G: number = S[6], H: number = S[7]
        for (let j: number = 0; j < 64; j++) {
            const a12: number = rotl(A, 12)
            const SS1: number = rotl((a12 + E + ROUND_CONSTANTS[j]) | 0, 7)
            const SS2: number = SS1 ^ a12
            const FF: number = j < 16 ? A ^ B ^ C : (A & B) | (A & C) | (B & C)
            const GG: number = j < 16 ? E ^ F ^ G : (E & F) | (~E & G)
            const TT1: number = (FF + D + SS2 + (W[j] ^ W[j + 4])) | 0
            const TT2: number = (GG + H + SS1 + W[j]) | 0
            D = C
            C = rotl(B, 9)
            B = A
            A = TT1
            H = G
            G = rotl(F, 19)
            F = E
            E = TT2 ^ rotl(TT2, 9) ^ rotl(TT2, 17)
        }
        S[0] ^= A
        S[1] ^= B
        S[2] ^= C
        S[3] ^= D
        S[4] ^= E
        S[5] ^= F
        S[6] ^= G
        S[7] ^= H
    }

    protected roundClean(): void {
        EXPANDED.fill(0)
    }

    public destroy(): void {
        this.destroyed = true
        this.buffer.fill(0)
        this.S.fill(0)
    }
}

/**
 * SM3 as a hash of @noble/hashes (its object identifier 1.2.156.10197.1.401)
 */
export const sm3: CHash<Sm3> = createHasher((): Sm3 => new Sm3(), {oid: Uint8Array.from([0x06, 0x08, 0x2a, 0x81, 0x1c, 0xcf, 0x55, 0x01, 0x83, 0x11])})
