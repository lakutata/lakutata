# Lakutata Security

`lakutata/security` (package `@lakutata/security`) provides password hashing with bcrypt or Argon2id (`PasswordHash`),
message signatures with HMAC (`Mac`) and authenticated encryption with AES-256-GCM (`Crypt`), the last two with key
rotation, the functions they are built on, and CSRF tokens and cookies for web applications. It uses `node:crypto` and
has no optional dependencies; both password algorithms are available on every runtime lakutata supports.
`lakutata/provider/passwordHash` exports only `PasswordHash`. The `@lakutata/security` README provides the details.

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
| Encrypt with a passphrase typed by a person | `encryptByPassword()` / `decryptByPassword()` (scrypt) |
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

## 4. Errors

| Exception | When |
|---|---|
| `PasswordTooLongException` | `PasswordHash.hash()` with bcrypt and a password longer than 72 bytes in UTF-8 |
| `InvalidSignatureException` | `Mac.unsignMessage()` with a message that was changed, that has no signature, or that an unknown key signed |
| `DecryptionFailedException` | `Crypt.decrypt()`, `decryptString()`, `decryptByKey()`, `decryptByPassword()`: a wrong key or password, changed or truncated data |
| `InvalidObjectOptionsException` (from `lakutata`) | The application launches with invalid provider options: no key, a key shorter than 16 characters, an unknown algorithm, `saltRounds` outside 4 to 31, `memoryCost`, `timeCost` or `parallelism` outside their bounds |

`verify()`, `verifyHMAC()`, `validate()`, `constantTimeEqual()` and `verifyCSRFToken()` return `false` for a wrong or
malformed signature, hash, secret or token, and `verifyCSRFToken()` also for a request without a session, instead of
throwing. `generateCSRFToken()` and `verifyCSRFToken()` throw a `RangeError` for a secret shorter than 16 bytes, and
`serializeCookie()` throws a `TypeError` for an invalid name, value or attribute.
