import {zstdDecode} from './Decoder.js'
import {encodeFrame, rawBlocksFrame} from './Encoder.js'

/**
 * Whether two byte arrays are equal
 * @param a
 * @param b
 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false
    for (let i: number = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false
    }
    return true
}

/**
 * The frame of the data the encoder gave, checked: it is decoded by our decoder, which checks what zstd checks, and
 * compared with the data (the content checksum, computed from the data, is not verified again). A frame which does not
 * give the data back (a defect of the encoder), or no frame (the encoder threw), is replaced by a frame of raw blocks
 * (RFC 8878 Raw_Block): the data stored as it is, which every decoder reads.
 * @param data
 * @param frame
 * @param checksum
 */
export function verifiedFrame(data: Uint8Array, frame: Uint8Array | undefined, checksum: boolean): Uint8Array {
    if (frame) {
        try {
            if (sameBytes(zstdDecode(frame, false), data)) return frame
        } catch {
            //The frame is invalid: it is replaced below
        }
    }
    return rawBlocksFrame(data, checksum)
}

/**
 * Compress data into a zstd frame with the JavaScript encoder (level 3), checked by decoding it (verifiedFrame)
 * @param data
 * @param checksum
 */
export function compressChecked(data: Uint8Array, checksum: boolean): Uint8Array {
    let frame: Uint8Array | undefined
    try {
        frame = encodeFrame(data, checksum)
    } catch {
        frame = undefined
    }
    return verifiedFrame(data, frame, checksum)
}
