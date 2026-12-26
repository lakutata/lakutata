# Lakutata Security

`lakutata/security` (package `@lakutata/security`) provides password hashing with bcrypt or Argon2id (`PasswordHash`),
message signatures with HMAC (`Mac`) and authenticated encryption (`Crypt`: AES-256-GCM by default, ChaCha20-Poly1305 or
SM4), the last two with key rotation, the functions they are built on, and CSRF tokens and cookies for web applications.
It also provides digests, signatures with key pairs, key agreement and SM2. Every algorithm works in every runtime the
framework runs on (Node.js, Bun, Electron, the executables of `@lakutata/builder`): the ones a runtime lacks come from
`@lakutata/crypto-compat`, installed with it. `lakutata/provider/passwordHash` exports only `PasswordHash`. The
`@lakutata/security` README provides the details.

## 1. The providers

`PasswordHash`, `Mac` and `Crypt` are providers: declare them in the application's `providers`, with their keys read
from the environment, then obtain them with `getObject()` or `@Inject`.

```typescript
import {Application} from 'lakutata'
import {Crypt, generateSecret, Mac, PasswordHash} from 'lakutata/security'

Application
    .run(() => ({
        id: 'security.app',
        name: 'Security',
        providers: {
            //bcrypt by default (saltRounds: 4 to 31, 10 by default); Argon2id with memoryCost, timeCost and parallelism
            passwordHash: {class: PasswordHash, algorithm: 'argon2id'},
            //The first key signs and encrypts, every key verifies and decrypts
            mac: {class: Mac, keys: [process.env.MAC_KEY ?? generateSecret()], algorithm: 'sha256'},
            crypt: {class: Crypt, keys: [process.env.CRYPT_KEY ?? generateSecret(), process.env.CRYPT_PREVIOUS_KEY ?? generateSecret()]}
        }
    }))
    .onLaunched(async (app: Application): Promise<void> => {
        const passwordHash: PasswordHash = await app.getObject<PasswordHash>('passwordHash')
        //A new salt for every hash
        const hash: string = await passwordHash.hash('correct horse battery staple')
        console.log(await passwordHash.validate('correct horse battery staple', hash))
        //Whether the hash should be regenerated: its algorithm or costs differ from the configured ones
        console.log(passwordHash.needsRehash(hash))

        const mac: Mac = await app.getObject<Mac>('mac')
        //'user:42.<signature>'
        const token: string = mac.signMessage('user:42')
        //InvalidSignatureException when the message was changed
        console.log(mac.unsignMessage(token))
        //A detached signature
        const signature: string = mac.sign('payload')
        console.log(mac.verify('payload', signature))

        const crypt: Crypt = await app.getObject<Crypt>('crypt')
        //AES-256-GCM, base64url; DecryptionFailedException when the data was changed
        const encrypted: string = crypt.encrypt('api-token-123')
        console.log(crypt.decryptString(encrypted), crypt.decrypt(encrypted).length)
    })
```

- **Passwords**: each hash includes its algorithm, its salt and its costs. Store it unchanged and check it with
  `validate()`, never with `===`. `validate()` reads the algorithm from the hash, so the bcrypt hashes keep validating
  after a move to Argon2id, and `needsRehash()` reports which hashes to regenerate the next time their users sign in. With
  bcrypt, `PasswordHash.hash()` rejects passwords longer than 72 bytes in UTF-8 (bcrypt ignores the bytes after the
  first 72) with `PasswordTooLongException`, and `validate()` returns `false` for them. Argon2id takes passwords of any
  length; its default costs (19 MiB of memory, 2 passes, 1 lane) are one of the minimum configurations OWASP lists.
- **Keys**: `Mac` and `Crypt` keys are strings of at least 16 characters. Generate them with `generateSecret()`
  (32 random bytes, base64url): a password used as a key is open to brute force.
- **Key rotation**: put the new key first and keep the previous ones while the data they signed or encrypted is still
  read.
- **Formats**: signatures and encrypted data are base64url strings without padding, safe in URLs and cookies.

## 2. Which tool for which secret

| Need | Use |
|---|---|
| Store a user password, check it at login | `PasswordHash` (bcrypt or Argon2id: slow and salted) |
| Detect tampering (cookies, links, webhooks) | `Mac`, `hmac()` / `verifyHMAC()` |
| Hide data and read it back | `Crypt`, `encryptByKey()` / `decryptByKey()` |
| Encrypt with a passphrase typed by a person | `encryptByPassword()` / `decryptByPassword()` (scrypt; PBKDF2-HMAC-SM3 for SM4) |
| Sign data that anyone with the public key can check | `generateSigningKeys()`, `sign()` / `verifySignature()` |
| Agree on a key with a peer | `generateAgreementKeys()`, `deriveSharedKey()` |
| Encrypt for the holder of an SM2 key; agree on a key with SM2 | `encryptBySM2()` / `decryptBySM2()`; `exchangeKeysBySM2()` |
| Compute a digest of data | `hash()` |
| Convert a key between PEM, DER and JWK | `exportKey()` |
| Generate a key or a token | `generateSecret()` |
| Compare a received secret with the expected one | `constantTimeEqual()` |
| Protect the requests of a session against cross-site request forgery | `generateCSRFToken()` / `verifyCSRFToken()` |
| Read the cookies of a request, write a cookie | `parseCookie()` / `serializeCookie()` |

## 3. The functions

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

//Signatures ('sha256', 'sha384', 'sha512')
const body: string = JSON.stringify({order: 42})
const signature: string = hmac(body, key, 'sha512')
console.log(verifyHMAC(body, signature, key, 'sha512'))

//Encrypted with a key, decrypted with any of the keys given: the current one or a previous one
const encrypted: string = encryptByKey('card ending 4242', key)
console.log(decryptByKey(encrypted, [key, generateSecret()]).toString('utf8'))

//Encryption with a passphrase (scrypt, asynchronous)
const backup: string = await encryptByPassword('backup contents', 'a long passphrase')
console.log((await decryptByPassword(backup, 'a long passphrase')).toString('utf8'))

//Constant-time comparison of a presented token
console.log(constantTimeEqual('presented-token', process.env.API_TOKEN ?? ''))
```

`encryptByKey()`, `encryptByPassword()` and `Crypt` take `algorithm`: `'aes-256-gcm'` (the default),
`'chacha20-poly1305'` or `'sm4'` (SM4 in CBC, authenticated by HMAC-SM3). The decryption reads the algorithm from the
data.

`generateCSRFToken()` generates tokens for the signed double-submit cookie pattern recommended by OWASP: a random value
and its HMAC, bound to the session of the user. The client sends the token back in a header or a form field of each
state-changing request, and `verifyCSRFToken()` checks it against the session of that request. A token has no
expiry of its own: it is valid for as long as its session. `parseCookie()` and `serializeCookie()` read and write
cookies as the `cookie` package does.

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

## 4. Signatures, key agreement, digests and SM2

The key pairs are generated off the main thread and returned in PEM; the functions take keys in PEM, DER, JWK or as key
objects. `sign()` uses the algorithm of the key, and `verifySignature()` returns `false` for a signature of other data,
of another key, or for a value that is not a signature. `deriveSharedKey()` derives a key from the agreement of two keys
with HKDF-SHA256. SM2 signs with the identifier of the signer (`1234567812345678` by default), encrypts and exchanges
keys as GB/T 32918 specifies; in DER, its signatures and ciphertexts are in the format of OpenSSL, and each verifies and
decrypts what the other produces.

```typescript
import {
    decryptBySM2,
    deriveSharedKey,
    encryptBySM2,
    generateAgreementKeys,
    generateSigningKeys,
    hash,
    sign,
    verifySignature
} from 'lakutata/security'

//'ed25519' by default; 'ed448', 'ecdsa-p256', 'ecdsa-secp256k1', 'ecdsa-brainpoolP256r1', 'rsa-pss', 'sm2'…
const {publicKey, privateKey} = await generateSigningKeys('ed25519')
console.log(verifySignature('an order', sign('an order', privateKey), publicKey))

//'x25519' by default; 'x448', 'ecdh-p256'…: both sides derive the same key
const alice = await generateAgreementKeys()
const bob = await generateAgreementKeys()
console.log(deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'chat'}).equals(deriveSharedKey(bob.privateKey, alice.publicKey, {info: 'chat'})))

//SM2 with the identifier of the signer; SM2 encryption
const sm2 = await generateSigningKeys('sm2')
console.log(verifySignature('an order', sign('an order', sm2.privateKey, {userId: 'alice'}), sm2.publicKey, {userId: 'alice'}))
console.log(decryptBySM2(encryptBySM2('a secret', sm2.publicKey), sm2.privateKey).toString('utf8'))

//'sha256' by default; 'sha3-256', 'blake2b512', 'sm3'…
console.log(hash('abc', 'sm3'))
```

## 5. Errors

| Exception | When |
|---|---|
| `PasswordTooLongException` | `PasswordHash.hash()` with bcrypt and a password longer than 72 bytes in UTF-8 |
| `InvalidSignatureException` | `Mac.unsignMessage()` with a message that was changed, that has no signature, or that an unknown key signed |
| `DecryptionFailedException` | `Crypt.decrypt()`, `decryptString()`, `decryptByKey()`, `decryptByPassword()`, `decryptBySM2()`: a wrong key or password, changed or truncated data |
| `InvalidObjectOptionsException` (from `lakutata`) | The application launches with invalid provider options: no key, a key shorter than 16 characters, an unknown algorithm, `saltRounds` outside 4 to 31, `memoryCost`, `timeCost` or `parallelism` outside their bounds |

`verify()`, `verifyHMAC()`, `verifySignature()`, `validate()`, `constantTimeEqual()` and `verifyCSRFToken()` return
`false` for a wrong or malformed signature, hash, secret or token, and `verifyCSRFToken()` also for a request without a
session, instead of throwing. `generateCSRFToken()` and `verifyCSRFToken()` throw a `RangeError` for a secret shorter
than 16 bytes, and `serializeCookie()` throws a `TypeError` for an invalid name, value or attribute.
