# @lakutata/security

English | [中文](README.zh-CN.md)

The security toolkit of the Lakutata framework, built on `node:crypto`: password hashing with bcrypt or Argon2id
(`PasswordHash`), message signatures with HMAC (`Mac`) and authenticated encryption (`Crypt`: AES-256-GCM by default,
ChaCha20-Poly1305 or SM4), both with key rotation, plus lower-level functions: HMAC signatures, random keys,
constant-time comparison, encryption with a key or a password, digests (SHA-2, SHA-3, BLAKE2, SM3), signatures with key
pairs (Ed25519, Ed448, ECDSA, RSA-PSS, SM2), key agreement (X25519, X448, ECDH), the encryption and the key exchange of
SM2, the conversion of keys, CSRF tokens and cookies. Every algorithm works in every runtime the framework runs on:
Node.js, Bun, Electron, and the executables built by `@lakutata/builder`. The umbrella package `lakutata` re-exports it
as `lakutata/security`, and `PasswordHash` alone as `lakutata/provider/passwordHash`.

## Installation

```shell
npm install lakutata
```

It has no optional dependencies. bcrypt is implemented in JavaScript. Argon2id runs natively where the runtime has
`crypto.argon2` (Node.js 24.7 and later, Bun), and in JavaScript in worker threads elsewhere. The rest uses
`node:crypto`, and the algorithms a runtime lacks (ChaCha20-Poly1305, SM2, SM3, SM4, Ed448, X448, secp256k1, brainpool
in Bun and Electron; SHA-3 and BLAKE2 in Electron) come from `@lakutata/crypto-compat`, installed with the package,
without changing `node:crypto` for the rest of the application.

## Usage

### The providers in an application

Declare the providers in the application's `providers`, with their keys read from the environment, then obtain them with
`getObject()` or `@Inject`. They are scoped, the default lifetime for providers.

```typescript
import {Application} from 'lakutata'
import {Crypt, generateSecret, Mac, PasswordHash} from 'lakutata/security'

Application
    .run(() => ({
        id: 'security.app',
        name: 'Security',
        providers: {
            passwordHash: {class: PasswordHash, saltRounds: 12},
            //The first key signs and encrypts, every key verifies and decrypts
            mac: {class: Mac, keys: [process.env.MAC_KEY ?? generateSecret()], algorithm: 'sha256'},
            crypt: {class: Crypt, keys: [process.env.CRYPT_KEY ?? generateSecret(), process.env.CRYPT_PREVIOUS_KEY ?? generateSecret()]}
        }
    }))
    .onLaunched(async (app: Application): Promise<void> => {
        const passwordHash: PasswordHash = await app.getObject('passwordHash')
        const hash: string = await passwordHash.hash('correct horse battery staple')
        console.log(await passwordHash.validate('correct horse battery staple', hash))

        const mac: Mac = await app.getObject('mac')
        const token: string = mac.signMessage('user:42')
        console.log(mac.unsignMessage(token))

        const crypt: Crypt = await app.getObject('crypt')
        console.log(crypt.decryptString(crypt.encrypt('api-token-123')))
    })
```

### Which tool for which secret

| Need | Use | Fit for passwords | Output |
|---|---|---|---|
| Store a user password, check it at login | `PasswordHash` (bcrypt or Argon2id) | yes: slow and salted | 60-character bcrypt hash (`$2b$10$...`), or the PHC string of Argon2id (`$argon2id$v=19$...`) |
| Detect tampering (cookies, links, webhooks) | `Mac`, `hmac()` / `verifyHMAC()` | no: fast, requires a random key | base64url HMAC (43 characters with SHA-256) |
| Hide and protect data, read it back | `Crypt`, `encryptByKey()` / `decryptByKey()` | no: requires a random key | base64url: version, salt, IV, tag, ciphertext |
| Encrypt with a passphrase typed by a person | `encryptByPassword()` / `decryptByPassword()` | yes, for encryption (scrypt; PBKDF2-HMAC-SM3 for SM4) | same format, another version |
| Sign data that anyone with the public key can check | `generateSigningKeys()`, `sign()` / `verifySignature()` | no | base64url signature; keys in PEM |
| Agree on a key with a peer | `generateAgreementKeys()`, `deriveSharedKey()` | no | the shared key (bytes) |
| Encrypt for the holder of an SM2 key; agree on a key with SM2 | `encryptBySM2()` / `decryptBySM2()`; `exchangeKeysBySM2()` | no | base64url ciphertext; the shared key |
| Compute a digest of data | `hash()` | no: use `PasswordHash` | hex (or base64, base64url, bytes) |
| Convert a key between PEM, DER and JWK | `exportKey()` | — | the key in the requested format |
| Generate a key or a token | `generateSecret()` | — | base64url random bytes (32 by default) |
| Compare a received secret with the expected one | `constantTimeEqual()` | no: use `PasswordHash.validate()` | boolean |
| Protect the requests of a session against cross-site request forgery | `generateCSRFToken()` / `verifyCSRFToken()` | — | `v1.`, a random value and its HMAC bound to the session |
| Read the cookies of a request, write a cookie | `parseCookie()` / `serializeCookie()` | — | the cookies by name, a `Set-Cookie` header |

- **Passwords**: each hash includes its algorithm, its own random salt and its costs. Store the hash unchanged and check
  it with `validate()`, never with `===`. `validate()` tells the algorithm by the prefix of the hash, whatever the
  configured one, and returns `false` for a value that is not a hash it checks. With bcrypt (the default),
  `PasswordHash.hash()` rejects a password longer than 72 bytes in UTF-8 with `PasswordTooLongException` (bcrypt would
  ignore the extra bytes), and the cost is `saltRounds` (4 to 31, 10 by default; each extra round doubles the time).
  With `algorithm: 'argon2id'`, passwords of any length are hashed, with `memoryCost`, `timeCost` and `parallelism`
  (19 MiB, 2 passes and 1 lane by default, one of the minimum configurations OWASP lists).
- **Moving to Argon2id**: set `algorithm: 'argon2id'`; the bcrypt hashes keep validating. After a successful
  `validate()`, `needsRehash()` reports whether the hash should be regenerated with the new algorithm or costs.
- **Keys**: `Mac` and `Crypt` keys are strings of at least 16 characters, used as UTF-8 bytes. Generate them
  with `generateSecret()` (32 random bytes): `Mac`, `Crypt` and `encryptByKey()` process their keys quickly, without
  slow key stretching, so a password used as a key is open to brute force. The functions reject an empty key with a
  `RangeError` but do not otherwise check its length.
- **Key rotation**: put the new key first, and keep the previous ones as long as data they signed or encrypted is still
  read. The first key signs and encrypts; every key verifies and decrypts.
- **Algorithms of the encryption**: `encryptByKey()`, `encryptByPassword()` and `Crypt` take `algorithm`:
  `'aes-256-gcm'` (the default), `'chacha20-poly1305'`, or `'sm4'` (SM4 in CBC, authenticated by HMAC-SM3, for projects
  that require Chinese commercial cryptography; a password is derived by PBKDF2-HMAC-SM3 with 600,000 iterations,
  stored in the data). The first byte of the data names the algorithm, so the decryption reads it from the data, and
  data encrypted earlier stays readable after the algorithm changes.
- **Formats**: signatures and encrypted data are base64url strings without padding, safe in URLs and cookies.
  Encrypted data is authenticated: any change makes decryption fail instead of returning altered data.

### The functions

```typescript
import {
    decryptByKey,
    decryptByPassword,
    encryptByKey,
    encryptByPassword,
    generateSecret,
    hmac,
    constantTimeEqual,
    verifyHMAC
} from 'lakutata/security'

const key: string = generateSecret()

//Signatures: the raw body and its signature, sent in a header
const body: string = JSON.stringify({order: 42})
const signature: string = hmac(body, key, 'sha512')
console.log(verifyHMAC(body, signature, key, 'sha512'))

//Encryption with a random key, decrypted with the current or a previous key
const encrypted: string = encryptByKey('card ending 4242', key)
console.log(decryptByKey(encrypted, [key, generateSecret()]).toString('utf8'))

//Encryption with a passphrase (scrypt, asynchronous)
const backup: string = await encryptByPassword('backup contents', 'a long passphrase')
console.log((await decryptByPassword(backup, 'a long passphrase')).toString('utf8'))

//Constant-time comparison of a presented token
console.log(constantTimeEqual('presented-token', process.env.API_TOKEN ?? ''))
```

### Signatures, key agreement and digests

`generateSigningKeys()` and `generateAgreementKeys()` generate key pairs off the main thread and return them in PEM (the
public key in SPKI, the private key in PKCS #8, encrypted when a passphrase is given). The functions take keys in PEM,
DER, JWK or as key objects. `sign()` uses the algorithm of the key: EdDSA; ECDSA on SHA-256, SHA-384 or SHA-512 by the
size of the curve; RSA with PSS on SHA-256; SM2 with the identifier of the signer. `verifySignature()` returns `false`
for a signature of other data or of another key, and for a value that is not a signature. `deriveSharedKey()` derives a
key from the agreement of two keys with HKDF-SHA256; give it an `info` naming the purpose of the key.

```typescript
import {deriveSharedKey, encryptByKey, generateAgreementKeys, generateSigningKeys, hash, sign, verifySignature} from 'lakutata/security'

//Ed25519 by default; 'ed448', 'ecdsa-p256', 'ecdsa-secp256k1', 'ecdsa-brainpoolP256r1', 'rsa-pss', 'sm2'…
const {publicKey, privateKey} = await generateSigningKeys('ed25519')
const signature: string = sign('an order', privateKey)
console.log(verifySignature('an order', signature, publicKey))

//Each side derives the same key from its private key and the other's public key
const alice = await generateAgreementKeys('x25519')
const bob = await generateAgreementKeys('x25519')
const key: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'messages from alice to bob'})
console.log(key.equals(deriveSharedKey(bob.privateKey, alice.publicKey, {info: 'messages from alice to bob'})))
console.log(encryptByKey('hello bob', key).length > 0)

//'sha256' by default; 'sha384', 'sha512', 'sha3-256', 'sha3-512', 'blake2b512', 'blake2s256', 'sm3'…
console.log(hash('abc', 'sha3-256'))
```

### SM2, SM3 and SM4

For projects that require Chinese commercial cryptography: SM4 encrypts with a key or a password (`{algorithm: 'sm4'}`),
SM3 hashes (`hash(data, 'sm3')`), and SM2 signs with the identifier of the signer (GB/T 32918.2; `1234567812345678` by
default, the one of GM/T 0009), encrypts (`encryptBySM2()`, the DER of GM/T 0009 by default, as OpenSSL writes it, or
the raw `c1c3c2` and `c1c2c3`) and exchanges keys (`exchangeKeysBySM2()`, GB/T 32918.3). The keys of
`generateSigningKeys('sm2')` serve all three. In DER, the signatures and the ciphertexts are in the format of OpenSSL:
each verifies and decrypts what the other produces.

```typescript
import {decryptBySM2, encryptByKey, encryptBySM2, generateSecret, generateSigningKeys, sign, verifySignature} from 'lakutata/security'

const {publicKey, privateKey} = await generateSigningKeys('sm2')
const signature: string = sign('an order', privateKey, {userId: 'alice@example.com'})
console.log(verifySignature('an order', signature, publicKey, {userId: 'alice@example.com'}))

const encrypted: string = encryptBySM2('a secret', publicKey)
console.log(decryptBySM2(encrypted, privateKey).toString('utf8'))

console.log(encryptByKey('a record', generateSecret(), {algorithm: 'sm4'}).length > 0)
```

In the key exchange, each side has its SM2 key pair, generates an ephemeral one for the exchange and sends its public key
to the other; both then compute the same key. The responder sends its `confirmation`, which the initiator compares with
its `peerConfirmation` by `constantTimeEqual()`, then the initiator sends its own, which the responder checks the same
way.

### CSRF tokens and cookies

`generateCSRFToken()` generates tokens for the signed double-submit cookie pattern recommended by OWASP: a random value
and its HMAC, bound to the session of the user. The client sends the token back in a header or a form field of each
state-changing request, and `verifyCSRFToken()` checks it against the session of that request (a request without a
session gives `false`). The token has no expiry of its own: it stays valid for as long as the session.
`parseCookie()` and `serializeCookie()` read and write the cookies as the `cookie` package does.

```typescript
import {generateCSRFToken, generateSecret, parseCookie, serializeCookie, verifyCSRFToken} from 'lakutata/security'

const csrfSecret: string = process.env.CSRF_SECRET ?? generateSecret()

//When the session starts: the token in a cookie that the page reads and sends back in the X-CSRF-Token header
const sessionId: string = generateSecret()
const token: string = generateCSRFToken(csrfSecret, sessionId)
console.log(serializeCookie('csrf', token, {secure: true, sameSite: 'strict', path: '/'}))

//On a state-changing request: the token from its header, the session from its cookie
const cookies: Record<string, string | undefined> = parseCookie(`session=${sessionId}; csrf=${token}`)
console.log(verifyCSRFToken(token, csrfSecret, cookies.session))
```

## API

| Export | What it is |
|---|---|
| `PasswordHash` | Provider hashing passwords with bcrypt or Argon2id: `hash()`, `validate()`, `needsRehash()`; the options `algorithm` (default `'bcrypt'`), `saltRounds` (default 10), `memoryCost`, `timeCost`, `parallelism` (default 19456 KiB, 2, 1) |
| `Mac` | Provider signing with HMAC and key rotation: `sign()`, `verify()`, `signMessage()`, `unsignMessage()`; the options `keys`, `algorithm` (default `'sha256'`) |
| `Crypt` | Provider encrypting with key rotation: `encrypt()`, `decrypt()`, `decryptString()`; the options `keys`, `algorithm` (default `'aes-256-gcm'`) |
| `hmac`, `verifyHMAC` | Sign data with a key, check a signature in constant time |
| `HMACAlgorithm` | The signature hash functions: `'sha256'`, `'sha384'`, `'sha512'` |
| `encryptByKey`, `decryptByKey` | Authenticated encryption with a random key (HKDF per message) |
| `encryptByPassword`, `decryptByPassword` | Authenticated encryption with a password (scrypt; PBKDF2-HMAC-SM3 for SM4) |
| `EncryptionAlgorithm`, `EncryptionOptions` | The algorithms of the encryption: `'aes-256-gcm'`, `'chacha20-poly1305'`, `'sm4'` |
| `hash`, `HashAlgorithm` | The digest of data: SHA-2, SHA-3, BLAKE2, SM3 |
| `generateSigningKeys`, `sign`, `verifySignature` | Key pairs that sign, the signatures and their checks |
| `SigningAlgorithm`, `SignatureOptions` | The algorithms of the signatures; the passphrase and the identifier of SM2 |
| `generateAgreementKeys`, `deriveSharedKey` | Key pairs of the key agreement, the shared key (HKDF-SHA256) |
| `AgreementAlgorithm`, `SharedKeyOptions` | The algorithms of the key agreement; the length, salt and info of the key |
| `encryptBySM2`, `decryptBySM2`, `SM2CiphertextFormat` | The encryption of SM2, its formats |
| `exchangeKeysBySM2`, `SM2KeyExchangeOptions` | The key exchange of SM2 |
| `exportKey`, `KeyExportOptions` | The conversion of a key between PEM, DER and JWK |
| `KeyInput`, `KeyPair` | A key as the functions take it; a key pair in PEM |
| `generateSecret` | A random key or token, base64url |
| `constantTimeEqual` | Compare two secrets in constant time, whatever their lengths |
| `generateCSRFToken`, `verifyCSRFToken` | CSRF tokens bound to a session (the signed double-submit cookie pattern) |
| `parseCookie`, `serializeCookie` | Parse a `Cookie` header, write a `Set-Cookie` header |
| `CookieParseOptions`, `CookieSerializeOptions` | Their options: the decoding of the values, the attributes of a cookie |
| `PasswordTooLongException`, `InvalidSignatureException`, `DecryptionFailedException` | The exceptions |

All of them are exported by `lakutata/security` and `@lakutata/security`. The typings document each declaration with
examples.

## Errors

| Exception | When |
|---|---|
| `PasswordTooLongException` (`E_PASSWORD_TOO_LONG`) | `PasswordHash.hash()` with a password longer than 72 bytes in UTF-8 |
| `InvalidSignatureException` (`E_INVALID_SIGNATURE`) | `Mac.unsignMessage()` with a message changed, unsigned or signed by an unknown key |
| `DecryptionFailedException` (`E_DECRYPTION_FAILED`) | `Crypt.decrypt()`, `decryptString()`, `decryptByKey()`, `decryptByPassword()`, `decryptBySM2()`: a wrong key or password, changed or truncated data |
| `InvalidObjectOptionsException` (from `lakutata`) | The application launches with invalid provider options: no key, a key shorter than 16 characters, an unknown algorithm, `saltRounds` outside 4 to 31 (a provider created without this options check, by a bare `Container` for example, throws `InvalidValueException` instead) |
| `RangeError` | `generateSecret()` with a negative or too large number of bytes; `hmac()`, `verifyHMAC()`, `encryptByKey()`, `decryptByKey()` with an empty key; `deriveSharedKey()` and `exchangeKeysBySM2()` with a length out of range; `encryptBySM2()` with empty data |
| `TypeError` | An unknown algorithm or format; a key that does not sign or agree (`sign()` with an X25519 key, `deriveSharedKey()` with keys of two types), a public key where a private key is needed, a non-SM2 key given to an SM2 function |

These exceptions have the HTTP status 500 unless the application maps them. `verify()`, `verifyHMAC()` (when a key is
provided), `verifySignature()`, `validate()` and `constantTimeEqual()` return `false` for a wrong or malformed signature,
hash or secret instead of throwing.

## See also

- The guide on the website: [Security](https://lakutata.com/guide/Security).
- `doc/en/Security.md` in the `lakutata` package (Chinese in `doc/zh`): the security tools guide.
- `@lakutata/core` (`lakutata`): providers, `Application` and dependency injection.
