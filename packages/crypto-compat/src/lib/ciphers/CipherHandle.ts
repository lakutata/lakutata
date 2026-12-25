/**
 * The state of a cipher, as the CipherBase of Node.js holds it (src/crypto/crypto_cipher.cc): the bytes in and out,
 * the authenticated data and the tag; the arguments are checked and converted by {@link Cipheriv} first
 */
export interface CipherHandle {
    /**
     * The output of the data given
     * @param data
     * @throws {Error} When the cipher refuses the data in its state ("Trying to add data in unsupported state")
     */
    update(data: Uint8Array): Buffer

    /**
     * The end of the output, the cipher closed
     * @throws {Error} When the cipher is closed ("Invalid state"), or the authentication fails
     */
    final(): Buffer

    /**
     * Give the additional authenticated data: false when the cipher does not take it in its state
     * @param data
     * @param plaintextLength The length of the plaintext (CCM), -1 when not given
     */
    setAAD(data: Uint8Array, plaintextLength: number): boolean

    /**
     * The tag of an authenticated encryption, once it ended; undefined otherwise
     */
    getAuthTag(): Buffer | undefined

    /**
     * Give the tag of an authenticated decryption: false when the cipher does not take it in its state
     * @param tag
     */
    setAuthTag(tag: Uint8Array): boolean

    /**
     * Turn the padding on or off: false when the cipher is closed
     * @param padding
     */
    setAutoPadding(padding: boolean): boolean
}

/**
 * The input of a handle
 */
export interface CipherHandleOptions {
    /**
     * The name of the cipher, as given (the errors name it so)
     */
    name: string
    decrypt: boolean
    key: Uint8Array
    /**
     * The initialization vector, null when none is given
     */
    iv: Uint8Array | null
    /**
     * The length of the authentication tag, -1 when not given
     */
    authTagLength: number
}
