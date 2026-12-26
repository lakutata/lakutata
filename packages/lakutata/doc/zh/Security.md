# Lakutata 安全

`lakutata/security`（`@lakutata/security` 包）提供基于 bcrypt 或 Argon2id 的密码哈希（`PasswordHash`）、基于 HMAC 的消息签名（`Mac`）和认证加密（`Crypt`：默认 AES-256-GCM，也可选 ChaCha20-Poly1305 或 SM4）、这些功能所基于的函数，以及供 Web 应用使用的 CSRF 令牌和 Cookie 函数；其中 `Mac` 和 `Crypt` 支持密钥轮换。此外还提供摘要、基于密钥对的签名、密钥协商和 SM2。所有算法在框架支持的每个运行时上都可用（Node.js、Bun、Electron，以及 `@lakutata/builder` 构建的可执行文件）：运行时缺少的算法由随其安装的 `@lakutata/crypto-compat` 提供。`lakutata/provider/passwordHash` 只导出 `PasswordHash`。详细说明见 `@lakutata/security` 的 README。

## 1. 提供者

`PasswordHash`、`Mac` 和 `Crypt` 都是提供者。请在应用的 `providers` 中声明这些提供者，并从环境变量读取其密钥，然后通过 `getObject()` 或 `@Inject` 获取。

```typescript
import {Application} from 'lakutata'
import {Crypt, generateSecret, Mac, PasswordHash} from 'lakutata/security'

Application
    .run(() => ({
        id: 'security.app',
        name: 'Security',
        providers: {
            //默认使用 bcrypt（saltRounds：4 到 31，默认 10）；Argon2id 的成本为 memoryCost、timeCost 和 parallelism
            passwordHash: {class: PasswordHash, algorithm: 'argon2id'},
            //第一个密钥用于签名和加密，所有密钥都可用于验证和解密
            mac: {class: Mac, keys: [process.env.MAC_KEY ?? generateSecret()], algorithm: 'sha256'},
            crypt: {class: Crypt, keys: [process.env.CRYPT_KEY ?? generateSecret(), process.env.CRYPT_PREVIOUS_KEY ?? generateSecret()]}
        }
    }))
    .onLaunched(async (app: Application): Promise<void> => {
        const passwordHash: PasswordHash = await app.getObject<PasswordHash>('passwordHash')
        //每次哈希都使用新的盐
        const hash: string = await passwordHash.hash('correct horse battery staple')
        console.log(await passwordHash.validate('correct horse battery staple', hash))
        //该哈希是否应重新生成：其算法或成本与配置不同
        console.log(passwordHash.needsRehash(hash))

        const mac: Mac = await app.getObject<Mac>('mac')
        //'user:42.<签名>'
        const token: string = mac.signMessage('user:42')
        //消息被篡改时抛出 InvalidSignatureException
        console.log(mac.unsignMessage(token))
        //单独的签名，不附在消息上
        const signature: string = mac.sign('payload')
        console.log(mac.verify('payload', signature))

        const crypt: Crypt = await app.getObject<Crypt>('crypt')
        //AES-256-GCM，base64url；数据被篡改时抛出 DecryptionFailedException
        const encrypted: string = crypt.encrypt('api-token-123')
        console.log(crypt.decryptString(encrypted), crypt.decrypt(encrypted).length)
    })
```

- **密码**：每个哈希值都包含其算法、盐和成本。请原样保存哈希值，并使用 `validate()` 校验，切勿使用 `===` 比较。`validate()` 从哈希值中读取算法，因此改用 Argon2id 后，原有的 bcrypt 哈希仍能通过校验；`needsRehash()` 指出哪些哈希应在用户下次登录时重新生成。使用 bcrypt 时，`PasswordHash.hash()` 拒绝 UTF-8 编码超过 72 字节的密码（bcrypt 会忽略前 72 字节之后的内容）并抛出 `PasswordTooLongException`；对于这类密码，`validate()` 返回 `false`。Argon2id 接受任意长度的密码，其默认成本（19 MiB 内存、2 轮、1 条通道）是 OWASP 列出的最低配置之一。
- **密钥**：`Mac` 和 `Crypt` 的密钥是长度至少为 16 个字符的字符串。请使用 `generateSecret()` 生成密钥（32 个随机字节，base64url），因为将密码用作密钥容易遭到暴力破解。
- **密钥轮换**：将新密钥放在最前面；只要仍需读取以旧密钥签名或加密的数据，就应保留旧密钥。
- **格式**：签名和加密数据都是不带填充的 base64url 字符串，可以安全地用于 URL 和 Cookie。

## 2. 按用途选择工具

| 需求 | 使用 |
|---|---|
| 保存用户密码，登录时校验 | `PasswordHash`（bcrypt 或 Argon2id：慢且加盐） |
| 检测篡改（Cookie、链接、webhook） | `Mac`、`hmac()` / `verifyHMAC()` |
| 隐藏数据，之后可以读回 | `Crypt`、`encryptByKey()` / `decryptByKey()` |
| 使用人工输入的口令加密 | `encryptByPassword()` / `decryptByPassword()`（scrypt；SM4 使用 PBKDF2-HMAC-SM3） |
| 签名数据，任何持有公钥的人都能验证 | `generateSigningKeys()`、`sign()` / `verifySignature()` |
| 与对方协商出一个密钥 | `generateAgreementKeys()`、`deriveSharedKey()` |
| 为 SM2 密钥的持有者加密；用 SM2 协商密钥 | `encryptBySM2()` / `decryptBySM2()`；`exchangeKeysBySM2()` |
| 计算数据的摘要 | `hash()` |
| 在 PEM、DER 和 JWK 之间转换密钥 | `exportKey()` |
| 生成密钥或令牌 | `generateSecret()` |
| 将收到的秘密与预期值比较 | `constantTimeEqual()` |
| 保护会话中的请求免受跨站请求伪造（CSRF） | `generateCSRFToken()` / `verifyCSRFToken()` |
| 读取请求的 Cookie，写入 Cookie | `parseCookie()` / `serializeCookie()` |

## 3. 函数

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

//签名（'sha256'、'sha384'、'sha512'）
const body: string = JSON.stringify({order: 42})
const signature: string = hmac(body, key, 'sha512')
console.log(verifyHMAC(body, signature, key, 'sha512'))

//用一个密钥加密，用给出的任一密钥解密：当前的或之前的
const encrypted: string = encryptByKey('card ending 4242', key)
console.log(decryptByKey(encrypted, [key, generateSecret()]).toString('utf8'))

//用口令加密（scrypt，异步）
const backup: string = await encryptByPassword('backup contents', 'a long passphrase')
console.log((await decryptByPassword(backup, 'a long passphrase')).toString('utf8'))

//以恒定时间比较收到的令牌
console.log(constantTimeEqual('presented-token', process.env.API_TOKEN ?? ''))
```

`encryptByKey()`、`encryptByPassword()` 和 `Crypt` 接受 `algorithm`：`'aes-256-gcm'`（默认）、`'chacha20-poly1305'` 或 `'sm4'`（CBC 模式的 SM4，用 HMAC-SM3 认证）。解密时从数据中读出算法。

`generateCSRFToken()` 生成 OWASP 推荐的签名双重提交 Cookie 模式所用的令牌：一个随机值及其 HMAC，与用户的会话绑定。对于每个会改变状态的请求，客户端在请求头或表单字段中发回该令牌，`verifyCSRFToken()` 根据该请求的会话进行校验。令牌本身没有有效期，在其会话存续期间一直有效。`parseCookie()` 和 `serializeCookie()` 按 `cookie` 包的规则读取和写入 Cookie。

```typescript
import {generateCSRFToken, generateSecret, parseCookie, serializeCookie, verifyCSRFToken} from 'lakutata/security'

const csrfSecret: string = process.env.CSRF_SECRET ?? generateSecret()

//会话开始时：令牌放在页面读取的 Cookie 中，页面在 X-CSRF-Token 请求头中发回
const sessionId: string = generateSecret()
const token: string = generateCSRFToken(csrfSecret, sessionId)
console.log(serializeCookie('csrf', token, {secure: true, sameSite: 'strict', path: '/'}))

//处理会改变状态的请求时：令牌取自请求头，会话取自 Cookie
const cookies: Record<string, string | undefined> = parseCookie(`session=${sessionId}; csrf=${token}`)
console.log(verifyCSRFToken(token, csrfSecret, cookies.session))
```

## 4. 签名、密钥协商、摘要和 SM2

密钥对在主线程之外生成，以 PEM 返回；这些函数接受 PEM、DER、JWK 格式的密钥或密钥对象。`sign()` 使用密钥本身的算法；签名对应的是其他数据或其他密钥，或者传入的值根本不是签名时，`verifySignature()` 返回 `false`。`deriveSharedKey()` 用 HKDF-SHA256 从两把密钥的协商结果派生出密钥。SM2 按 GB/T 32918 的规定带签名者的标识签名（默认 `1234567812345678`）、加密和交换密钥；DER 格式的签名和密文与 OpenSSL 的格式相同，双方可以互相验签和解密。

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

//默认 'ed25519'；也可选 'ed448'、'ecdsa-p256'、'ecdsa-secp256k1'、'ecdsa-brainpoolP256r1'、'rsa-pss'、'sm2' 等
const {publicKey, privateKey} = await generateSigningKeys('ed25519')
console.log(verifySignature('an order', sign('an order', privateKey), publicKey))

//默认 'x25519'；也可选 'x448'、'ecdh-p256' 等：双方派生出相同的密钥
const alice = await generateAgreementKeys()
const bob = await generateAgreementKeys()
console.log(deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'chat'}).equals(deriveSharedKey(bob.privateKey, alice.publicKey, {info: 'chat'})))

//带签名者标识的 SM2 签名；SM2 加密
const sm2 = await generateSigningKeys('sm2')
console.log(verifySignature('an order', sign('an order', sm2.privateKey, {userId: 'alice'}), sm2.publicKey, {userId: 'alice'}))
console.log(decryptBySM2(encryptBySM2('a secret', sm2.publicKey), sm2.privateKey).toString('utf8'))

//默认 'sha256'；也可选 'sha3-256'、'blake2b512'、'sm3' 等
console.log(hash('abc', 'sm3'))
```

## 5. 错误

| 异常 | 抛出时机 |
|---|---|
| `PasswordTooLongException` | 使用 bcrypt 时，传给 `PasswordHash.hash()` 的密码在 UTF-8 编码下超过 72 字节 |
| `InvalidSignatureException` | 传给 `Mac.unsignMessage()` 的消息曾被篡改、没有签名，或由未知的密钥签名 |
| `DecryptionFailedException` | `Crypt.decrypt()`、`decryptString()`、`decryptByKey()`、`decryptByPassword()`、`decryptBySM2()`：密钥或口令错误，或者数据被篡改或截断 |
| `InvalidObjectOptionsException`（来自 `lakutata`） | 应用启动时提供者的选项无效：缺少密钥、密钥短于 16 个字符、算法未知、`saltRounds` 不在 4 到 31 之间，或 `memoryCost`、`timeCost`、`parallelism` 超出范围 |

`verify()`、`verifyHMAC()`、`verifySignature()`、`validate()`、`constantTimeEqual()` 和 `verifyCSRFToken()` 遇到错误的或格式不正确的签名、哈希、秘密或令牌时返回 `false`，而不会抛出异常；请求没有会话时，`verifyCSRFToken()` 也返回 `false`。`generateCSRFToken()` 和 `verifyCSRFToken()` 在秘密短于 16 字节时抛出 `RangeError`，`serializeCookie()` 在名称、值或属性无效时抛出 `TypeError`。
