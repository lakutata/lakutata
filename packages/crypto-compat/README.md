# @lakutata/crypto-compat

English | [中文](README.zh-CN.md)

The `node:crypto` algorithms that some runtimes lack, in JavaScript: Argon2 (`argon2`, `argon2Sync`), ChaCha20-Poly1305,
ChaCha20, AES in the CCM, OCB, XTS and CFB modes, AES key wrap with and without padding, SM4, ARIA (with ARIA-GCM and
ARIA-CCM) and Camellia, and the digests SM3, SHA-3, SHAKE, BLAKE2, SHA-512/224 and SHA-512/256. They have the interface
of `node:crypto`, give the same results, and throw where it throws. In the executables that `@lakutata/builder` compiles
with Bun, these algorithms are part of `node:crypto` itself, along with the key types Bun lacks (Ed448, X448, EC on
secp256k1, SM2 and the brainpool curves, RSA-PSS), the generation of DSA keys and their signatures, and AES-OCB in
`crypto.subtle`, so application and dependency code that uses them runs there as it does on Node.js. Elsewhere,
`compatCrypto()` gives libraries a `node:crypto` with these algorithms in any runtime, Electron included, without
changing `node:crypto` itself. The package also implements SM2 as GB/T 32918 defines it (signatures with the identifier
of the signer, encryption, key exchange), which `node:crypto` lacks in every runtime. Applications do not need to
install the package: the builder includes it in the executables, and `@lakutata/security` uses it where the runtime has
no native implementation.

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
where those of `node:crypto` throw:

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
| AES-OCB (RFC 7253) | `aes-128-ocb`, `aes-192-ocb`, `aes-256-ocb` | 16, 24, 32 bytes | 1 to 15 bytes | 1 to 16 bytes, required |
| AES-XTS (IEEE 1619) | `aes-128-xts`, `aes-256-xts` | 32, 64 bytes: two AES keys, which must differ to encrypt | 16 bytes (the tweak) | none |
| AES in CFB | `aes-128-cfb`, `aes-128-cfb1`, `aes-128-cfb8`, and the same for 192 and 256 bits | 16, 24, 32 bytes | 16 bytes | none |
| SM4 (GB/T 32907) | `sm4-ecb`, `sm4-cbc` (`sm4`), `sm4-cfb` (`sm4-cfb128`), `sm4-ofb` (`sm4-ofb128`), `sm4-ctr` | 16 bytes | 16 bytes; none for ECB (`null`) | none |
| ARIA (RFC 5794) | `aria-128-ecb`, `aria-128-cbc` (`aria128`), `aria-128-cfb`, `aria-128-cfb1`, `aria-128-cfb8`, `aria-128-ofb`, `aria-128-ctr`, and the same for 192 and 256 bits | 16, 24, 32 bytes | 16 bytes; none for ECB (`null`) | none |
| ARIA-GCM (RFC 5794, NIST SP 800-38D) | `aria-128-gcm`, `aria-192-gcm`, `aria-256-gcm` | 16, 24, 32 bytes | 1 to 128 bytes | 4, 8, or 12 to 16 bytes, 16 by default |
| ARIA-CCM (RFC 5794, RFC 3610) | `aria-128-ccm`, `aria-192-ccm`, `aria-256-ccm` | 16, 24, 32 bytes | 7 to 13 bytes | 4 to 16 bytes, even, required |
| Camellia (RFC 3713) | `camellia-128-ecb`, `camellia-128-cbc` (`camellia128`), `camellia-128-cfb`, `camellia-128-cfb1`, `camellia-128-cfb8`, `camellia-128-ofb`, `camellia-128-ctr`, and the same for 192 and 256 bits | 16, 24, 32 bytes | 16 bytes; none for ECB (`null`) | none |

The ciphers that have an object identifier also take it as a name, as OpenSSL does (`2.16.840.1.101.3.4.1.7` for
`aes-128-ccm`, `1.2.410.200046.1.1.2` for `aria-128-cbc`…). AES-CCM, AES-OCB, AES-XTS, AES in CFB and the key wraps
compute the AES blocks with the native AES of the runtime; the modes around them are in JavaScript. SM4, ARIA and
Camellia are in JavaScript entirely. ECB and CBC pad their blocks as OpenSSL does (`setAutoPadding(false)` turns the
padding off); CFB, OFB and CTR are stream modes. Their sequences of calls are these: a CCM message is taken in one
update (an encryption that never calls `update()` encrypts an empty message), and a CCM decryption gives its plaintext
only when its tag matches; an OCB or GCM decryption gives its plaintext as it goes, and its `final()` throws when the
tag does not match; AES-XTS takes one data unit (16 bytes to 16 MiB) in a single update and encrypts it under the IV,
and a key wrap takes its data in a single update (the `final()` of either throws without that update); ChaCha20-Poly1305
takes its additional data before its message.

### node:crypto in any runtime: compatCrypto()

`compatCrypto()` gives the functions of `node:crypto` with the algorithms of the package where the runtime lacks them,
for a library that runs in Node.js, Bun and Electron: the ciphers, the digests (with HMAC, PBKDF2 and HKDF on them), the
generation and the reading of keys, `sign()`, `verify()`, `diffieHellman()`, the RSA encryption, and `exportKey()`,
which replaces `key.export()`. Where the runtime has every algorithm (Node.js), or is patched already (the executables),
its functions are those of `node:crypto`. Elsewhere they are those of a copy of `node:crypto` with the algorithms added:
`node:crypto` itself, the prototypes of the runtime and its globals stay as they are, and the code of the algorithms is
loaded the first time one is used. Its key objects are for its own functions: to pass a key to other code, export it
first (PEM, DER or JWK).

```typescript
import {compatCrypto} from '@lakutata/crypto-compat/compat'

const crypto = compatCrypto()
//Ed448 and SM3 in Bun and Electron too
const {privateKey, publicKey} = crypto.generateKeyPairSync('ed448')
console.log(crypto.verify(null, Buffer.from('m'), publicKey, crypto.sign(null, Buffer.from('m'), privateKey)))
console.log(crypto.createHash('sm3').update('abc').digest('hex'))
//A private key of the runtime encrypted with SM4, which Bun lacks
const ec = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'})
console.log(crypto.exportKey(ec.privateKey, {type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}))
```

In Electron, `compatCrypto()` also signs and verifies with the digests BoringSSL refuses (SHA-3, SHA-512/224,
SHA-512/256, RIPEMD-160 and MD5 on RSA and EC keys, BLAKE2 on EC keys, and digests given by their object identifiers or
by the other names of OpenSSL), with X9.31 padding, and with DSA keys, whose signatures Electron verifies but cannot
create; it encrypts with OAEP on those digests too. It decrypts PKCS #1 v1.5 with the implicit rejection of OpenSSL, as
Node.js does, where Electron itself throws on a wrong padding; and when `publicEncrypt` and `privateDecrypt` use a
padding other than OAEP, it takes `oaepHash` and `oaepLabel` and ignores them, as Node.js does.

### SM2 of GB/T 32918

`sm2Sign()` and `sm2Verify()` sign with the identifier of the signer (GB/T 32918.2; `1234567812345678` by default, the
one of GM/T 0009), in DER by default or in IEEE P1363. `sm2Encrypt()` and `sm2Decrypt()` encrypt (GB/T 32918.4) in the
DER of GM/T 0009, or in the raw formats C1C3C2 and C1C2C3 that other libraries use, with or without the 04 prefix.
`sm2KeyExchange()` computes one side of the key exchange (GB/T 32918.3) and its confirmation values. They take the SM2
keys that `compatCrypto()` reads, in any runtime: EC keys on the curve SM2 and the SM2 keys of OpenSSL, as key objects
or in the forms `createPrivateKey` and `createPublicKey` take. In DER, the signatures and the ciphertexts are in the
format of OpenSSL: each verifies and decrypts what the other produces (`pkeyutl`, with `-pkeyopt distid:` for the
identifier). `crypto.sign('sm3', …)` of Node.js signs with an empty identifier instead, and `node:crypto` neither
encrypts nor exchanges keys with SM2.

```typescript
import {compatCrypto} from '@lakutata/crypto-compat/compat'
import {sm2Decrypt, sm2Encrypt, sm2Sign, sm2Verify} from '@lakutata/crypto-compat/sm2'

const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
const signature: Buffer = sm2Sign('an order', privateKey, {userId: 'alice@example.com'})
console.log(sm2Verify('an order', signature, publicKey, {userId: 'alice@example.com'}))
console.log(sm2Decrypt(sm2Encrypt('a secret', publicKey), privateKey).toString())
```

### In the executables compiled by Bun

`@lakutata/builder` starts each executable (and each of its worker threads) by adding these ciphers to the `node:crypto`
of Bun. `crypto.getCiphers()` lists them, `crypto.getCipherInfo()` describes them, and the names that OpenSSL gives to
ciphers Bun has under other names (`aes128`, `des3`, `id-aes128-GCM`…) work too, and so do the object identifiers of the
ciphers Bun has (`2.16.840.1.101.3.4.1.2` for `aes-128-cbc`…). The ciphers Bun has stay native. Triple DES in the CFB
and OFB modes and the Triple DES key wrap are left out: they throw an error that names the cipher and suggests AES-GCM
or ChaCha20-Poly1305.

The executables also get the key types Bun lacks: Ed448, X448, EC keys on secp256k1, SM2 and the brainpool curves of RFC
5639 of 224 bits and more (brainpoolP224r1, brainpoolP256r1, brainpoolP320r1, brainpoolP384r1, brainpoolP512r1, and the
twisted curves brainpoolP224t1 to brainpoolP512t1), and RSA-PSS keys. In `node:crypto` you can generate them, and import
and export them in the formats Node.js supports for each type (PEM, DER, JWK, encrypted or not). Ed448, EC and RSA-PSS
keys sign and verify (`crypto.sign` and `crypto.verify`, Ed448 with an optional context; EC and RSA-PSS also with
`createSign` and `createVerify`), and X448 and EC keys derive shared secrets (`crypto.diffieHellman`, and `createECDH`
for EC). DSA keys, which Bun reads but neither generates nor signs with, are generated by `generateKeyPair('dsa', …)`
and `generateKeyPairSync('dsa', …)` (`modulusLength` and `divisorLength`), and sign and verify with `crypto.sign`,
`crypto.verify`, `createSign` and `createVerify`, in DER or in IEEE P1363 (`dsaEncoding`). RSA keys decrypt PKCS #1 v1.5
(`RSA_PKCS1_PADDING`) in `privateDecrypt` as Node.js does, with the implicit rejection of OpenSSL: a ciphertext whose
padding is wrong gives a message derived from the key and the ciphertext instead of an error, so that the padding cannot
be probed.

In `crypto.subtle`, Ed448 and X448 work as they do on Node.js: generation, import and export in the formats Node.js
supports, signatures with an optional context, `deriveBits`, `deriveKey`, `wrapKey`, `unwrapKey` and `getPublicKey`.
AES-OCB works there as well: `generateKey`, `importKey` and `exportKey` (`raw-secret` and `jwk`), `encrypt` and
`decrypt` with an IV of 1 to 15 bytes and a tag of 64, 96 or 128 bits, `wrapKey`, `unwrapKey` and `deriveKey`.
`KeyObject.from()` and `keyObject.toCryptoKey()` convert between their key objects and CryptoKeys.

The executables also have the ShangMi algorithms (SM2, SM3, SM4), which work as they do on Node.js. SM3 works under each
of its names (`sm3`, `RSA-SM3`, `sm3WithRSAEncryption`, `1.2.156.10197.1.401`, in any case) wherever `node:crypto` takes
a digest: `createHash`, `createHmac`, `crypto.hash`, `pbkdf2`, `hkdf`, signatures, and the `oaepHash` of `publicEncrypt`
and `privateDecrypt`; `getHashes()` lists it, along with `blake2s256`, `shake128` and `shake256`, which Bun computes
without listing them. The hashes, HMAC, PBKDF2, HKDF, the signatures (one-shot, and through Sign and Verify objects) and
the `oaepHash` of OAEP also take the digests by their object identifiers (`2.16.840.1.101.3.4.2.1` for `sha256`…) and by
the other names OpenSSL gives them (`SHA-256`, `SHA2-512/224`…). HMAC, PBKDF2 and HKDF work on BLAKE2s, for which Bun
has no HMAC (on SHAKE they fail as on Node.js). Bun's own key types sign and encrypt as they do on Node.js: RSA keys and
EC keys on the NIST curves sign with every digest Node.js takes for them (SM3, SHA-3, SHA-512/224, SHA-512/256, MD5,
RIPEMD-160 and, for EC keys, BLAKE2), RSA keys also with X9.31 padding and with PSS with the maximum or automatic salt
length, which Bun lacks, and RSA keys encrypt with OAEP on SM3 and on the other digests Bun refuses for OAEP. SM2 keys
generated on the curve `SM2` are EC keys, which sign with ECDSA. SM2 keys read from PEM or DER are OpenSSL's SM2 keys,
as on Node.js: `crypto.sign('sm3', …)` gives an SM2 signature with an empty user identifier (ID), not the default
`1234567812345678` that other SM2 tools often use. To sign with SM2 by a generated pair, export its private key and read
it back; to sign with an identifier, use `sm2Sign()`.

A signature with the PSS padding and no `saltLength` uses the largest salt length
(`crypto.constants.RSA_PSS_SALTLEN_MAX_SIGN`) and checks a signature of any salt length, as Node.js does from version
24.24; give `saltLength` where the other side expects a fixed one.

Private keys can be encrypted with the ciphers of the table above, and with those Bun has but does not encrypt keys with
(AES in the ECB, CFB, OFB, CTR and GCM modes, two-key Triple DES); each cipher gives the results it gives on Node.js and
throws where it throws there. PKCS #8 with PBES2 takes the ciphers PBES2 has an object identifier for
(`cipher: 'sm4-cbc'`, `'aria-256-cbc'`, `'camellia-128-ctr'`…): AES in ECB, CBC, CFB (CFB1 and CFB8 written as CFB) and
OFB; ARIA, Camellia and SM4 in ECB, CBC, CFB, OFB and CTR; Triple DES (`des-ede`, `des-ede3-cbc`); and the AES key
wraps. The PEM of PKCS #1 and SEC 1 takes every cipher with an IV. As on Node.js, the keys written in PEM with CCM, GCM
or OCB cannot be read back, and the key wrap without padding takes only data whose length is a multiple of 8 bytes.
Encrypted keys whose PBKDF2 uses HMAC-SM3 can be read too. This applies when keys are exported, when key pairs are
generated, and when an encrypted private key is given to any `node:crypto` function that takes a key, whatever the type
of the key.

The keys of the types Bun lacks and the CryptoKeys of Ed448, X448 and AES-OCB stay in the thread that created them:
passing one to `postMessage()`, `structuredClone()` or a worker's `workerData` throws a `DataCloneError`. To use a key in
another thread, export it and import it there. DSA keys are Bun's own and go to other threads as on Node.js.

## API

| Export | What it is |
|---|---|
| `argon2`, `argon2Sync` | Argon2 (RFC 9106), as `crypto.argon2` and `crypto.argon2Sync` of Node.js |
| `Argon2Algorithm`, `Argon2Parameters` | The variant (`'argon2id'`, `'argon2i'`, `'argon2d'`) and the input of a derivation |
| `createCipheriv`, `createDecipheriv` | The cipher objects of the ciphers above |
| `Cipheriv`, `Decipheriv` | Their classes: transform streams, as those of `node:crypto` |
| `getCiphers`, `hasCipher`, `getCipherInfo` | The names of the ciphers, whether a name is one of them, their information |
| `CompatCipherInfo` | What `getCipherInfo` gives: name, numeric identifier, mode, block size, key and IV lengths |
| `compatCrypto`, `CompatCrypto` | A `node:crypto` with the algorithms of the package in any runtime (also `@lakutata/crypto-compat/compat`) |
| `sm2Sign`, `sm2Verify` | The signatures of SM2 with the identifier of the signer |
| `sm2Encrypt`, `sm2Decrypt` | The encryption of SM2, in DER, C1C3C2 or C1C2C3 |
| `sm2KeyExchange` | One side of the SM2 key exchange: the key and the confirmation values |
| `Sm2Key`, `Sm2SignatureOptions`, `Sm2EncryptionOptions`, `Sm2KeyExchangeOptions`, `Sm2KeyExchangeResult` | Their keys, options and results (the functions of SM2 also from `@lakutata/crypto-compat/sm2`) |

The typings document every declaration, with examples.

## Errors

A call throws where the same call to `node:crypto` throws. A call with invalid arguments, or in an invalid state, throws
an error with a code of `node:crypto` (`ERR_CRYPTO_INVALID_IV`, `ERR_CRYPTO_INVALID_KEYLEN`,
`ERR_CRYPTO_INVALID_AUTH_TAG`, `ERR_CRYPTO_INVALID_STATE`, `ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`…), and a failed
authentication throws `Error: Unsupported state or unable to authenticate data` from `final()`, as OpenSSL does. The
wording of the messages changes between versions of Node.js: check whether a call throws rather than its message.

## License

MIT. The ChaCha20 block function, Poly1305, Argon2, SHA-3, SHAKE, BLAKE2, SHA-512/224, SHA-512/256 and the elliptic
curves come from `@noble/ciphers`, `@noble/hashes` and `@noble/curves` (MIT), included as they are published. SM3 and
SM4 follow their standards and sm-crypto-v2 (MIT); SM2 follows GB/T 32918 and GM/T 0009; ARIA and Camellia follow RFC
5794 and RFC 3713. The cipher objects, the keys, Ed448, X448 and AES-OCB in `crypto.subtle` and the errors follow
Node.js (MIT), parts of which come from webidl-conversions (BSD-2-Clause) and Deno (MIT); the CCM, OCB, XTS, CFB and GCM
modes, DSA, the implicit rejection of PKCS #1 v1.5, the signatures of X9.31 and the checks of decrypted keys follow
OpenSSL (Apache License 2.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).