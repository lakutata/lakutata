# @lakutata/security

[English](README.md) | 中文

Lakutata 框架的安全工具包，基于 `node:crypto` 构建，提供基于 bcrypt 或 Argon2id 的密码哈希（`PasswordHash`）、基于 HMAC 的消息签名（`Mac`）和认证加密（`Crypt`：默认 AES-256-GCM，也可选 ChaCha20-Poly1305 或 SM4），后两者都支持密钥轮换；此外还提供更底层的函数：HMAC 签名、随机密钥、恒定时间比较、用密钥或口令加密、摘要（SHA-2、SHA-3、BLAKE2、SM3）、基于密钥对的签名（Ed25519、Ed448、ECDSA、RSA-PSS、SM2）、密钥协商（X25519、X448、ECDH）、SM2 的加密和密钥交换、密钥格式转换、CSRF 令牌和 Cookie。所有算法在框架支持的每个运行时上都可用：Node.js、Bun、Electron，以及 `@lakutata/builder` 构建的可执行文件。`lakutata` 包通过 `lakutata/security` 重新导出本包，并通过 `lakutata/provider/passwordHash` 单独导出 `PasswordHash`。

## 安装

```shell
npm install lakutata
```

本包没有可选依赖。bcrypt 以 JavaScript 实现。Argon2id 在运行时带有 `crypto.argon2` 时（Node.js 24.7 及以上版本、Bun）使用原生实现，否则在 worker 线程中以 JavaScript 计算。其余部分使用 `node:crypto`；运行时缺少的算法（Bun 和 Electron 缺少的 ChaCha20-Poly1305、SM2、SM3、SM4、Ed448、X448、secp256k1、brainpool，以及 Electron 缺少的 SHA-3、BLAKE2）由随本包安装的 `@lakutata/crypto-compat` 提供，不会改变应用其余部分所用的 `node:crypto`。

## 用法

### 在应用中使用提供者

请在应用的 `providers` 中声明这些提供者，并从环境变量读取其密钥，然后通过 `getObject()` 或 `@Inject` 获取。这些提供者的生命周期类型为作用域（scoped），即提供者的默认类型。

```typescript
import {Application} from 'lakutata'
import {Crypt, generateSecret, Mac, PasswordHash} from 'lakutata/security'

Application
    .run(() => ({
        id: 'security.app',
        name: 'Security',
        providers: {
            passwordHash: {class: PasswordHash, saltRounds: 12},
            //第一个密钥用于签名和加密，所有密钥都可用于验证和解密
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

### 按用途选择工具

| 需求 | 使用 | 是否适合密码 | 输出 |
|---|---|---|---|
| 保存用户密码，登录时校验 | `PasswordHash`（bcrypt 或 Argon2id） | 适合：慢且加盐 | 60 个字符的 bcrypt 哈希（`$2b$10$...`），或 Argon2id 的 PHC 字符串（`$argon2id$v=19$...`） |
| 检测篡改（Cookie、链接、webhook） | `Mac`、`hmac()` / `verifyHMAC()` | 不适合：速度快，需要随机密钥 | base64url 格式的 HMAC（使用 SHA-256 时为 43 个字符） |
| 隐藏和保护数据，之后仍可读取 | `Crypt`、`encryptByKey()` / `decryptByKey()` | 不适合：需要随机密钥 | base64url：版本、盐、IV、标签、密文 |
| 根据用户输入的口令加密 | `encryptByPassword()` / `decryptByPassword()` | 适合，用于加密（scrypt；SM4 用 PBKDF2-HMAC-SM3） | 格式相同，版本不同 |
| 签名数据，任何持有公钥的人都能验证 | `generateSigningKeys()`、`sign()` / `verifySignature()` | 不适合 | base64url 格式的签名；PEM 格式的密钥 |
| 与对方协商出一个密钥 | `generateAgreementKeys()`、`deriveSharedKey()` | 不适合 | 共享密钥（字节） |
| 为 SM2 密钥的持有者加密；用 SM2 协商密钥 | `encryptBySM2()` / `decryptBySM2()`；`exchangeKeysBySM2()` | 不适合 | base64url 格式的密文；共享密钥 |
| 计算数据的摘要 | `hash()` | 不适合：请使用 `PasswordHash` | 十六进制（或 base64、base64url、字节） |
| 在 PEM、DER 和 JWK 之间转换密钥 | `exportKey()` | — | 所要求格式的密钥 |
| 生成密钥或令牌 | `generateSecret()` | — | base64url 格式的随机字节（默认 32 个） |
| 将收到的秘密与预期值比较 | `constantTimeEqual()` | 不适合：请使用 `PasswordHash.validate()` | 布尔值 |
| 防止会话中的请求遭到跨站请求伪造 | `generateCSRFToken()` / `verifyCSRFToken()` | — | `v1.`、一个随机值及其与会话绑定的 HMAC |
| 读取请求的 Cookie，写出 Cookie | `parseCookie()` / `serializeCookie()` | — | 以名称为键的 Cookie，一个 `Set-Cookie` 头 |

- **密码**：每个哈希都包含它的算法、它自己的随机盐和计算成本。请原样保存哈希值，并使用 `validate()` 校验，切勿使用 `===` 比较。`validate()` 按哈希的前缀判断算法，与配置的算法无关；值不是它能校验的哈希时返回 `false`。使用 bcrypt（默认）时，`PasswordHash.hash()` 拒绝 UTF-8 编码超过 72 字节的密码（bcrypt 会忽略前 72 字节之后的内容）并抛出 `PasswordTooLongException`，计算成本为 `saltRounds`（4 到 31，默认 10；每增加一轮，耗时翻倍）。设置 `algorithm: 'argon2id'` 时，任意长度的密码都可以哈希，成本为 `memoryCost`、`timeCost` 和 `parallelism`（默认 19 MiB、2 轮、并行度 1，是 OWASP 列出的几组最低配置之一）。
- **改用 Argon2id**：设置 `algorithm: 'argon2id'` 后，原有的 bcrypt 哈希仍可校验；在 `validate()` 成功之后，`needsRehash()` 会指出该哈希是否需要按新的算法或成本重新生成。
- **密钥**：`Mac` 和 `Crypt` 的密钥是长度至少为 16 个字符的字符串，按 UTF-8 字节使用。请使用 `generateSecret()` 生成密钥（32 个随机字节），因为 `Mac`、`Crypt` 和 `encryptByKey()` 处理密钥很快，不做慢速的密钥拉伸，将密码用作密钥容易遭到暴力破解。这些函数遇到空密钥会抛出 `RangeError`，除此之外不检查密钥的长度。
- **密钥轮换**：将新密钥放在最前面；只要仍需读取以旧密钥签名或加密的数据，就应保留旧密钥。第一个密钥用于签名和加密，所有密钥都可用于验证和解密。
- **加密算法**：`encryptByKey()`、`encryptByPassword()` 和 `Crypt` 接受 `algorithm`：`'aes-256-gcm'`（默认）、`'chacha20-poly1305'` 或 `'sm4'`（CBC 模式的 SM4，用 HMAC-SM3 认证，供要求使用国密算法的项目选用；口令用 PBKDF2-HMAC-SM3 派生，迭代 600,000 次，次数保存在数据中）。数据的第一个字节标明算法，因此解密时从数据中读出算法；更改算法后，之前加密的数据仍能读取。
- **格式**：签名和加密数据都是不带填充的 base64url 字符串，可以安全地用于 URL 和 Cookie。加密数据经过认证：数据有任何改动，解密都会失败，而不是返回被改过的数据。

### 函数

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

//签名：原始请求体，以及放在请求头中发送的签名
const body: string = JSON.stringify({order: 42})
const signature: string = hmac(body, key, 'sha512')
console.log(verifyHMAC(body, signature, key, 'sha512'))

//用随机密钥加密，用当前的或之前的密钥解密
const encrypted: string = encryptByKey('card ending 4242', key)
console.log(decryptByKey(encrypted, [key, generateSecret()]).toString('utf8'))

//用口令加密（scrypt，异步）
const backup: string = await encryptByPassword('backup contents', 'a long passphrase')
console.log((await decryptByPassword(backup, 'a long passphrase')).toString('utf8'))

//以恒定时间比较收到的令牌
console.log(constantTimeEqual('presented-token', process.env.API_TOKEN ?? ''))
```

### 签名、密钥协商和摘要

`generateSigningKeys()` 和 `generateAgreementKeys()` 在主线程之外生成密钥对，并以 PEM 返回（公钥为 SPKI，私钥为 PKCS #8，给出口令时加密）。这些函数接受 PEM、DER、JWK 格式的密钥或密钥对象。`sign()` 使用密钥本身的算法：EdDSA；ECDSA，按曲线大小用 SHA-256、SHA-384 或 SHA-512；RSA，用 PSS 和 SHA-256；SM2，带签名者的标识。签名对应的是其他数据或其他密钥，或者传入的值根本不是签名时，`verifySignature()` 返回 `false`。`deriveSharedKey()` 用 HKDF-SHA256 从两把密钥的协商结果派生出密钥；请通过 `info` 说明该密钥的用途。

```typescript
import {deriveSharedKey, encryptByKey, generateAgreementKeys, generateSigningKeys, hash, sign, verifySignature} from 'lakutata/security'

//默认 Ed25519；也可选 'ed448'、'ecdsa-p256'、'ecdsa-secp256k1'、'ecdsa-brainpoolP256r1'、'rsa-pss'、'sm2' 等
const {publicKey, privateKey} = await generateSigningKeys('ed25519')
const signature: string = sign('an order', privateKey)
console.log(verifySignature('an order', signature, publicKey))

//双方各用自己的私钥和对方的公钥，派生出相同的密钥
const alice = await generateAgreementKeys('x25519')
const bob = await generateAgreementKeys('x25519')
const key: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'messages from alice to bob'})
console.log(key.equals(deriveSharedKey(bob.privateKey, alice.publicKey, {info: 'messages from alice to bob'})))
console.log(encryptByKey('hello bob', key).length > 0)

//默认 'sha256'；也可选 'sha384'、'sha512'、'sha3-256'、'sha3-512'、'blake2b512'、'blake2s256'、'sm3' 等
console.log(hash('abc', 'sha3-256'))
```

### SM2、SM3 和 SM4

供要求使用国密算法的项目选用：SM4 用密钥或口令加密（`{algorithm: 'sm4'}`），SM3 计算摘要（`hash(data, 'sm3')`），SM2 带签名者的标识签名（GB/T 32918.2；默认 `1234567812345678`，即 GM/T 0009 规定的值）、加密（`encryptBySM2()`，默认为 GM/T 0009 的 DER 格式，与 OpenSSL 输出的格式相同，也可选原始的 `c1c3c2` 和 `c1c2c3`）以及交换密钥（`exchangeKeysBySM2()`，GB/T 32918.3）。`generateSigningKeys('sm2')` 生成的密钥这三种用途都适用。DER 格式的签名和密文与 OpenSSL 的格式相同，双方可以互相验签和解密。

```typescript
import {decryptBySM2, encryptByKey, encryptBySM2, generateSecret, generateSigningKeys, sign, verifySignature} from 'lakutata/security'

const {publicKey, privateKey} = await generateSigningKeys('sm2')
const signature: string = sign('an order', privateKey, {userId: 'alice@example.com'})
console.log(verifySignature('an order', signature, publicKey, {userId: 'alice@example.com'}))

const encrypted: string = encryptBySM2('a secret', publicKey)
console.log(decryptBySM2(encrypted, privateKey).toString('utf8'))

console.log(encryptByKey('a record', generateSecret(), {algorithm: 'sm4'}).length > 0)
```

密钥交换时，双方各有一对 SM2 密钥，并各自为这次交换生成一对临时密钥，把临时公钥发给对方；之后双方算出相同的密钥。响应方发出它的 `confirmation`，发起方用 `constantTimeEqual()` 将其与自己的 `peerConfirmation` 比较；随后发起方发出自己的确认值，响应方以同样的方式校验。

### CSRF 令牌与 Cookie

`generateCSRFToken()` 按 OWASP 推荐的签名双重提交 Cookie 模式生成令牌：一个随机值及其与用户会话绑定的 HMAC。客户端在会修改数据的请求中，通过请求头或表单字段把令牌发回，`verifyCSRFToken()` 根据该请求的会话进行校验（没有会话的请求得到 `false`）。令牌本身没有有效期，在会话有效期间一直有效。`parseCookie()` 和 `serializeCookie()` 读取和写出 Cookie 的方式与 `cookie` 包相同。

```typescript
import {generateCSRFToken, generateSecret, parseCookie, serializeCookie, verifyCSRFToken} from 'lakutata/security'

const csrfSecret: string = process.env.CSRF_SECRET ?? generateSecret()

//会话开始时：令牌放在页面可读取的 Cookie 中，页面通过 X-CSRF-Token 请求头把它发回
const sessionId: string = generateSecret()
const token: string = generateCSRFToken(csrfSecret, sessionId)
console.log(serializeCookie('csrf', token, {secure: true, sameSite: 'strict', path: '/'}))

//请求要修改数据时：取请求头中的令牌和 Cookie 中的会话
const cookies: Record<string, string | undefined> = parseCookie(`session=${sessionId}; csrf=${token}`)
console.log(verifyCSRFToken(token, csrfSecret, cookies.session))
```

## API

| 导出 | 说明 |
|---|---|
| `PasswordHash` | 用 bcrypt 或 Argon2id 哈希密码的提供者：`hash()`、`validate()`、`needsRehash()`；选项 `algorithm`（默认 `'bcrypt'`）、`saltRounds`（默认 10）、`memoryCost`、`timeCost`、`parallelism`（默认 19456 KiB、2、1） |
| `Mac` | 用 HMAC 签名并支持密钥轮换的提供者：`sign()`、`verify()`、`signMessage()`、`unsignMessage()`；选项 `keys`、`algorithm`（默认 `'sha256'`） |
| `Crypt` | 加密并支持密钥轮换的提供者：`encrypt()`、`decrypt()`、`decryptString()`；选项 `keys`、`algorithm`（默认 `'aes-256-gcm'`） |
| `hmac`、`verifyHMAC` | 用密钥签名数据；以恒定时间校验签名 |
| `HMACAlgorithm` | 签名使用的哈希函数：`'sha256'`、`'sha384'`、`'sha512'` |
| `encryptByKey`、`decryptByKey` | 用随机密钥做认证加密（每条消息使用 HKDF） |
| `encryptByPassword`、`decryptByPassword` | 用口令做认证加密（scrypt；SM4 用 PBKDF2-HMAC-SM3） |
| `EncryptionAlgorithm`、`EncryptionOptions` | 加密算法：`'aes-256-gcm'`、`'chacha20-poly1305'`、`'sm4'` |
| `hash`、`HashAlgorithm` | 数据的摘要：SHA-2、SHA-3、BLAKE2、SM3 |
| `generateSigningKeys`、`sign`、`verifySignature` | 用于签名的密钥对、签名及其校验 |
| `SigningAlgorithm`、`SignatureOptions` | 签名算法；口令和 SM2 的标识 |
| `generateAgreementKeys`、`deriveSharedKey` | 用于密钥协商的密钥对、共享密钥（HKDF-SHA256） |
| `AgreementAlgorithm`、`SharedKeyOptions` | 密钥协商算法；密钥的长度、盐和 info |
| `encryptBySM2`、`decryptBySM2`、`SM2CiphertextFormat` | SM2 加密及其格式 |
| `exchangeKeysBySM2`、`SM2KeyExchangeOptions` | SM2 密钥交换 |
| `exportKey`、`KeyExportOptions` | 在 PEM、DER 和 JWK 之间转换密钥 |
| `KeyInput`、`KeyPair` | 这些函数接受的密钥；PEM 格式的密钥对 |
| `generateSecret` | 随机密钥或令牌，base64url 格式 |
| `constantTimeEqual` | 以恒定时间比较两个秘密，无论二者的长度是否相同 |
| `generateCSRFToken`、`verifyCSRFToken` | 与会话绑定的 CSRF 令牌（签名双重提交 Cookie 模式） |
| `parseCookie`、`serializeCookie` | 解析 `Cookie` 请求头，写出 `Set-Cookie` 响应头 |
| `CookieParseOptions`、`CookieSerializeOptions` | 二者的选项：值的解码方式、Cookie 的属性 |
| `PasswordTooLongException`、`InvalidSignatureException`、`DecryptionFailedException` | 异常 |

以上各项均由 `lakutata/security` 和 `@lakutata/security` 导出。类型声明中的每一项都附有说明和示例。

## 错误

| 异常 | 抛出时机 |
|---|---|
| `PasswordTooLongException`（`E_PASSWORD_TOO_LONG`） | 传给 `PasswordHash.hash()` 的密码在 UTF-8 编码下超过 72 字节 |
| `InvalidSignatureException`（`E_INVALID_SIGNATURE`） | 传给 `Mac.unsignMessage()` 的消息曾被篡改、没有签名，或由未知的密钥签名 |
| `DecryptionFailedException`（`E_DECRYPTION_FAILED`） | `Crypt.decrypt()`、`decryptString()`、`decryptByKey()`、`decryptByPassword()`、`decryptBySM2()`：密钥或口令错误，或者数据被篡改或截断 |
| `InvalidObjectOptionsException`（来自 `lakutata`） | 应用启动时提供者的选项无效：缺少密钥、密钥短于 16 个字符、算法未知，或 `saltRounds` 不在 4 到 31 之间（若提供者的创建未经过此项检查，例如在单独的 `Container` 中创建，则抛出 `InvalidValueException`） |
| `RangeError` | `generateSecret()` 的字节数为负数或过大；`hmac()`、`verifyHMAC()`、`encryptByKey()`、`decryptByKey()` 的密钥为空；`deriveSharedKey()` 和 `exchangeKeysBySM2()` 的长度超出范围；`encryptBySM2()` 的数据为空 |
| `TypeError` | 算法或格式未知；密钥不能签名或协商（如用 X25519 密钥调用 `sign()`，用两种类型的密钥调用 `deriveSharedKey()`）；需要私钥时给了公钥；SM2 的函数收到的不是 SM2 密钥 |

除非应用另行映射，这些异常的 HTTP 状态码均为 500。`verify()`、`verifyHMAC()`（给出了密钥时）、`verifySignature()`、`validate()` 和 `constantTimeEqual()` 遇到错误的或格式不正确的签名、哈希或秘密时返回 `false`，而不会抛出异常。

## 另见

- 网站上的指南：[安全](https://lakutata.com/zh/guide/Security)。
- `lakutata` 包中的 `doc/zh/Security.md`：安全工具指南。
- `@lakutata/core`（`lakutata`）：提供者、`Application` 和依赖注入。
