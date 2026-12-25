# @lakutata/crypto-compat

English | [中文](README.zh-CN.md)

The `node:crypto` algorithms that some runtimes lack, in JavaScript, with the interface, the results and the errors of
`node:crypto`: Argon2 (`argon2`, `argon2Sync`), ChaCha20-Poly1305, ChaCha20, AES-CCM and AES key wrap, with and without
padding. In the executables that `@lakutata/builder` compiles with Bun, these ciphers are part of `node:crypto` itself,
along with the key types Bun lacks (Ed448, X448, EC on secp256k1 and the brainpool r1 curves, RSA-PSS), so application
and dependency code that uses them runs there as it does on Node.js. Applications do not
need to install the package: the builder includes it in the executables, and `@lakutata/security` uses it where the
runtime has no native implementation (the Argon2id hashes of `PasswordHash`).

## Installation

```shell
npm install @lakutata/crypto-compat
```

It runs on Node.js 18.10 and later, Bun, Electron and NW.js, and has no dependencies.

## Usage

### Argon2

`argon2Sync` and `argon2` take the arguments of `crypto.argon2Sync` and `crypto.argon2` of Node.js, and give the same
keys:

```typescript
import {randomBytes} from 'node:crypto'
import {argon2, argon2Sync} from '@lakutata/crypto-compat'

const parameters = {message: 'correct horse battery staple', nonce: randomBytes(16), parallelism: 1, tagLength: 32, memory: 19456, passes: 2}
//Blocks the thread for the whole derivation
const key: Buffer = argon2Sync('argon2id', parameters)
//Derives in a worker thread, as the native one derives in the thread pool of Node.js
argon2('argon2id', parameters, (error: Error | null, derived?: Buffer): void => {
    if (error) throw error
    console.log(derived!.equals(key))
})
```

### Ciphers

`createCipheriv` and `createDecipheriv` give cipher objects that behave as those of `node:crypto`: transform streams with
`update()`, `final()`, `setAAD()`, `getAuthTag()` and `setAuthTag()`, which give the same output for each call and throw
the same errors (with the same `code`):

```typescript
import {randomBytes} from 'node:crypto'
import {createCipheriv, createDecipheriv} from '@lakutata/crypto-compat'

const key: Buffer = randomBytes(16)
const nonce: Buffer = randomBytes(13)
const aad: Buffer = Buffer.from('frame 42')
const message: Buffer = Buffer.from('temperature 21.5')
//AES-CCM, as Bluetooth, Zigbee and other device protocols use it: the plaintext length given with the AAD
const cipher = createCipheriv('aes-128-ccm', key, nonce, {authTagLength: 8})
cipher.setAAD(aad, {plaintextLength: message.length})
const ciphertext: Buffer = Buffer.concat([cipher.update(message) as Buffer, cipher.final() as Buffer])
const decipher = createDecipheriv('aes-128-ccm', key, nonce, {authTagLength: 8})
decipher.setAuthTag(cipher.getAuthTag())
decipher.setAAD(aad, {plaintextLength: ciphertext.length})
console.log((decipher.update(ciphertext) as Buffer).toString())
decipher.final()
```

| Cipher | Names (in any case) | Key | IV | Tag |
|---|---|---|---|---|
| ChaCha20-Poly1305 (RFC 8439) | `chacha20-poly1305` | 32 bytes | 12 bytes | 1 to 16 bytes, 16 by default |
| ChaCha20 (OpenSSL's IV: the 32-bit block counter, then the nonce) | `chacha20` | 32 bytes | 16 bytes | none |
| AES-CCM (RFC 3610) | `aes-128-ccm`, `aes-192-ccm`, `aes-256-ccm`, `id-aes128-CCM`… | 16, 24, 32 bytes | 7 to 13 bytes | 4 to 16 bytes, even, required |
| AES key wrap (RFC 3394) | `id-aes128-wrap`, `aes128-wrap`… | 16, 24, 32 bytes | 8 bytes (`a6a6a6a6a6a6a6a6`) | none |
| AES key wrap with padding (RFC 5649) | `id-aes128-wrap-pad`, `aes128-wrap-pad`… | 16, 24, 32 bytes | 4 bytes (`a65959a6`) | none |

AES-CCM and the key wraps compute the AES blocks with the native AES of the runtime; the modes around them are in
JavaScript. Their sequences of calls follow those of OpenSSL, which `node:crypto` uses: a CCM message is taken in one
update, a CCM decryption gives its plaintext only when its tag matches, and each update of a key wrap wraps the data it
is given on its own.

### In the executables compiled by Bun

`@lakutata/builder` starts each executable (and each of its worker threads) by adding these ciphers to the
`node:crypto` of Bun. `crypto.getCiphers()` lists them, `crypto.getCipherInfo()` describes them, and the names that
OpenSSL gives to ciphers Bun has under other names (`aes128`, `des3`, `id-aes128-GCM`…) work too. The ciphers Bun has
stay native. Triple DES in the CFB and OFB modes and the Triple DES key wrap are left out: they throw an error that
names the cipher and suggests AES-GCM or ChaCha20-Poly1305.

The executables also get the key types Bun lacks: Ed448, X448, EC keys on secp256k1, brainpoolP256r1, brainpoolP384r1
and brainpoolP512r1, and RSA-PSS keys. In `node:crypto` you can generate them, and import and export them in the formats
Node.js supports for each type (PEM, DER, JWK, encrypted or not). Ed448, EC and RSA-PSS keys sign and verify
(`crypto.sign` and `crypto.verify`, Ed448 with an optional context; EC and RSA-PSS also with `createSign` and
`createVerify`), and X448 and EC keys derive shared secrets (`crypto.diffieHellman`, and `createECDH` for EC). In
`crypto.subtle`, Ed448 and X448 work as they do on Node.js: generation, import and export in the formats Node.js
supports, signatures with an optional context, `deriveBits`, `deriveKey`, `wrapKey`, `unwrapKey` and `getPublicKey`.
`KeyObject.from()` and `keyObject.toCryptoKey()` convert between their key objects and CryptoKeys.

These keys and their CryptoKeys stay in the thread that created them: passing one to `postMessage()`, `structuredClone()`
or a worker's `workerData` throws a `DataCloneError`. To use a key in another thread, export it and import it there.

## API

| Export | What it is |
|---|---|
| `argon2`, `argon2Sync` | Argon2 (RFC 9106), as `crypto.argon2` and `crypto.argon2Sync` of Node.js |
| `Argon2Algorithm`, `Argon2Parameters` | The variant (`'argon2id'`, `'argon2i'`, `'argon2d'`) and the input of a derivation |
| `createCipheriv`, `createDecipheriv` | The cipher objects of the ciphers above |
| `Cipheriv`, `Decipheriv` | Their classes: transform streams, as those of `node:crypto` |
| `getCiphers`, `hasCipher`, `getCipherInfo` | The names of the ciphers, whether a name is one of them, their information |
| `CompatCipherInfo` | What `getCipherInfo` gives: name, numeric identifier, mode, block size, key and IV lengths |

The typings document every declaration, with examples.

## Errors

The errors are those of `node:crypto`, with its codes: `ERR_CRYPTO_INVALID_IV`, `ERR_CRYPTO_INVALID_KEYLEN`,
`ERR_CRYPTO_INVALID_AUTH_TAG`, `ERR_CRYPTO_INVALID_STATE`, `ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`… A failed
authentication throws `Error: Unsupported state or unable to authenticate data` from `final()`, as OpenSSL does.

## License

MIT. The ChaCha20 block function, Poly1305, Argon2 and the elliptic curves come from `@noble/ciphers`, `@noble/hashes`
and `@noble/curves` (MIT), included as they are published. The cipher objects, the keys, Ed448 and X448 in
`crypto.subtle` and the errors follow Node.js (MIT), parts of which come from webidl-conversions (BSD-2-Clause) and Deno
(MIT); the CCM mode follows OpenSSL (Apache License 2.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
