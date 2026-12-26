# @lakutata/crypto-compat

[English](README.md) | 中文

用 JavaScript 实现部分运行时缺少的 `node:crypto` 算法：Argon2（`argon2`、`argon2Sync`）、ChaCha20-Poly1305、ChaCha20、CCM、OCB、XTS 和 CFB 模式的 AES，带填充和不带填充的 AES 密钥包装，SM4，ARIA（含 ARIA-GCM 和 ARIA-CCM），Camellia，以及 SM3、SHA-3、SHAKE、BLAKE2、SHA-512/224 和 SHA-512/256 摘要。接口和结果与 `node:crypto` 相同；`node:crypto` 会抛出错误的调用，这里同样抛出错误。在 `@lakutata/builder` 用 Bun 编译的可执行文件中，`node:crypto` 本身就带有这些算法，还带有 Bun 缺少的密钥类型（Ed448、X448、secp256k1、SM2 和 brainpool 曲线上的 EC、RSA-PSS）、DSA 密钥的生成及其签名，以及 `crypto.subtle` 中的 AES-OCB，应用和依赖包中用到它们的代码，在可执行文件里的运行结果与在 Node.js 上相同。在其他环境中，`compatCrypto()` 为库提供一个在任何运行时（包括 Electron）都带有这些算法的 `node:crypto`，而不改动 `node:crypto` 本身。这个包还按 GB/T 32918 实现了 SM2（带签名者标识的签名、加密、密钥交换），任何运行时的 `node:crypto` 都没有这些功能。应用不需要安装这个包：打包工具会把它放进可执行文件，`@lakutata/security` 在运行时没有原生实现时使用它。

## 安装

```shell
npm install @lakutata/crypto-compat
```

可在 Node.js 18.10 及以上版本、Bun、Electron 和 NW.js 上运行，没有依赖。

## 用法

### Argon2

`argon2Sync` 和 `argon2` 的参数与 Node.js 的 `crypto.argon2Sync`、`crypto.argon2` 相同，得到的密钥也相同：

```typescript
import {randomBytes} from 'node:crypto'
import {argon2, argon2Sync} from '@lakutata/crypto-compat'

const parameters = {message: 'correct horse battery staple', nonce: randomBytes(16), parallelism: 1, tagLength: 32, memory: 19456, passes: 2}
//在整个派生过程中阻塞线程
const key: Buffer = argon2Sync('argon2id', parameters)
//在 worker 线程中计算，与原生实现在 Node.js 线程池中计算一样
argon2('argon2id', parameters, (error: Error | null, derived?: Buffer): void => {
    if (error) throw error
    console.log(derived!.equals(key))
})
```

### 加密算法

`createCipheriv` 和 `createDecipheriv` 返回的加密对象与 `node:crypto` 的行为一致：它们是转换流（transform stream），提供 `update()`、`final()`、`setAAD()`、`getAuthTag()` 和 `setAuthTag()`，每次调用的输出相同，`node:crypto` 会抛出错误的调用，这里同样抛出错误：

```typescript
import {randomBytes} from 'node:crypto'
import {createCipheriv, createDecipheriv} from '@lakutata/crypto-compat'

const key: Buffer = randomBytes(16)
const nonce: Buffer = randomBytes(13)
const aad: Buffer = Buffer.from('frame 42')
const message: Buffer = Buffer.from('temperature 21.5')
//AES-CCM，蓝牙、Zigbee 等设备协议采用这种用法：明文长度随附加数据一起给出
const cipher = createCipheriv('aes-128-ccm', key, nonce, {authTagLength: 8})
cipher.setAAD(aad, {plaintextLength: message.length})
const ciphertext: Buffer = Buffer.concat([cipher.update(message) as Buffer, cipher.final() as Buffer])
const decipher = createDecipheriv('aes-128-ccm', key, nonce, {authTagLength: 8})
decipher.setAuthTag(cipher.getAuthTag())
decipher.setAAD(aad, {plaintextLength: ciphertext.length})
console.log((decipher.update(ciphertext) as Buffer).toString())
decipher.final()
```

| 算法 | 名称（不区分大小写） | 密钥 | IV | 标签 |
|---|---|---|---|---|
| ChaCha20-Poly1305（RFC 8439） | `chacha20-poly1305` | 32 字节 | 12 字节 | 1 至 16 字节，默认 16 |
| ChaCha20（OpenSSL 的 IV：32 位块计数器，后接 nonce） | `chacha20` | 32 字节 | 16 字节 | 无 |
| AES-CCM（RFC 3610） | `aes-128-ccm`、`aes-192-ccm`、`aes-256-ccm`、`id-aes128-CCM` 等 | 16、24、32 字节 | 7 至 13 字节 | 4 至 16 字节，偶数，必须指定 |
| AES 密钥包装（RFC 3394） | `id-aes128-wrap`、`aes128-wrap` 等 | 16、24、32 字节 | 8 字节（`a6a6a6a6a6a6a6a6`） | 无 |
| 带填充的 AES 密钥包装（RFC 5649） | `id-aes128-wrap-pad`、`aes128-wrap-pad` 等 | 16、24、32 字节 | 4 字节（`a65959a6`） | 无 |
| AES-OCB（RFC 7253） | `aes-128-ocb`、`aes-192-ocb`、`aes-256-ocb` | 16、24、32 字节 | 1 至 15 字节 | 1 至 16 字节，必须指定 |
| AES-XTS（IEEE 1619） | `aes-128-xts`、`aes-256-xts` | 32、64 字节：两个 AES 密钥，加密时两者不能相同 | 16 字节（调整值） | 无 |
| CFB 模式的 AES | `aes-128-cfb`、`aes-128-cfb1`、`aes-128-cfb8`，192 位和 256 位同理 | 16、24、32 字节 | 16 字节 | 无 |
| SM4（GB/T 32907） | `sm4-ecb`、`sm4-cbc`（`sm4`）、`sm4-cfb`（`sm4-cfb128`）、`sm4-ofb`（`sm4-ofb128`）、`sm4-ctr` | 16 字节 | 16 字节；ECB 不需要（`null`） | 无 |
| ARIA（RFC 5794） | `aria-128-ecb`、`aria-128-cbc`（`aria128`）、`aria-128-cfb`、`aria-128-cfb1`、`aria-128-cfb8`、`aria-128-ofb`、`aria-128-ctr`，192 位和 256 位同理 | 16、24、32 字节 | 16 字节；ECB 不需要（`null`） | 无 |
| ARIA-GCM（RFC 5794、NIST SP 800-38D） | `aria-128-gcm`、`aria-192-gcm`、`aria-256-gcm` | 16、24、32 字节 | 1 至 128 字节 | 4、8 或 12 至 16 字节，默认 16 |
| ARIA-CCM（RFC 5794、RFC 3610） | `aria-128-ccm`、`aria-192-ccm`、`aria-256-ccm` | 16、24、32 字节 | 7 至 13 字节 | 4 至 16 字节，偶数，必须指定 |
| Camellia（RFC 3713） | `camellia-128-ecb`、`camellia-128-cbc`（`camellia128`）、`camellia-128-cfb`、`camellia-128-cfb1`、`camellia-128-cfb8`、`camellia-128-ofb`、`camellia-128-ctr`，192 位和 256 位同理 | 16、24、32 字节 | 16 字节；ECB 不需要（`null`） | 无 |

有对象标识符的算法与 OpenSSL 一样，也可以用对象标识符作为名称（`aes-128-ccm` 为 `2.16.840.1.101.3.4.1.7`，`aria-128-cbc` 为 `1.2.410.200046.1.1.2`，等等）。AES-CCM、AES-OCB、AES-XTS、CFB 模式的 AES 和密钥包装中的 AES 分组运算使用运行时的原生 AES，外层的模式用 JavaScript 实现。SM4、ARIA 和 Camellia 完全用 JavaScript 实现。ECB 和 CBC 按 OpenSSL 的方式填充分组（`setAutoPadding(false)` 可关闭填充）；CFB、OFB 和 CTR 是流模式。各种调用顺序下的行为如下：CCM 的消息只能在一次 update 中给出（加密时从未调用 `update()`，则加密一条空消息），CCM 解密只有在标签匹配时才给出明文；OCB 和 GCM 解密边处理边给出明文，标签不匹配时由 `final()` 抛出错误；AES-XTS 只接受一次 update，其数据为一个数据单元（16 字节至 16 MiB），在 IV 下加密；密钥包装也只接受一次 update（没有这次 update 时，两者的 `final()` 都会抛出错误）；ChaCha20-Poly1305 的附加数据须在消息之前给出。

### 在任何运行时中使用 node:crypto：compatCrypto()

`compatCrypto()` 提供 `node:crypto` 的函数，运行时缺少的算法由这个包补上，适合需要在 Node.js、Bun 和 Electron 中运行的库：加密算法，摘要（以及基于摘要的 HMAC、PBKDF2 和 HKDF），密钥的生成和读入，`sign()`、`verify()`、`diffieHellman()`，RSA 加密，以及代替 `key.export()` 的 `exportKey()`。如果运行时具备所有算法（Node.js），或者已经打过补丁（可执行文件），它的函数就是 `node:crypto` 的函数。否则是补上了这些算法的 `node:crypto` 副本的函数：`node:crypto` 本身、运行时的原型和全局对象都保持原样，算法的代码在第一次用到时才加载。它的密钥对象只供它自己的函数使用；交给其他代码时，先导出为 PEM、DER 或 JWK。

```typescript
import {compatCrypto} from '@lakutata/crypto-compat/compat'

const crypto = compatCrypto()
//在 Bun 和 Electron 中同样可用 Ed448 和 SM3
const {privateKey, publicKey} = crypto.generateKeyPairSync('ed448')
console.log(crypto.verify(null, Buffer.from('m'), publicKey, crypto.sign(null, Buffer.from('m'), privateKey)))
console.log(crypto.createHash('sm3').update('abc').digest('hex'))
//用 Bun 缺少的 SM4 加密运行时自己的私钥
const ec = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'})
console.log(crypto.exportKey(ec.privateKey, {type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}))
```

在 Electron 中，`compatCrypto()` 还可以用 BoringSSL 拒绝的摘要签名和验签（RSA 和 EC 密钥上的 SHA-3、SHA-512/224、SHA-512/256、RIPEMD-160 和 MD5，EC 密钥上的 BLAKE2，以及以对象标识符或 OpenSSL 的其他名称给出的摘要），可以用 X9.31 填充签名，也可以用 DSA 密钥签名（Electron 本身只能验证 DSA 签名）；OAEP 加密同样可以使用这些摘要。它解密 PKCS #1 v1.5 时与 Node.js 一样采用 OpenSSL 的隐式拒绝（Electron 本身对填充错误的密文会报错）；`publicEncrypt` 和 `privateDecrypt` 使用 OAEP 以外的填充方式时，它也与 Node.js 一样接受并忽略 `oaepHash` 和 `oaepLabel`。

### GB/T 32918 的 SM2

`sm2Sign()` 和 `sm2Verify()` 按 GB/T 32918.2 签名和验签，签名时带签名者的标识（默认为 GM/T 0009 规定的 `1234567812345678`），签名格式默认为 DER，也可以是 IEEE P1363。`sm2Encrypt()` 和 `sm2Decrypt()` 按 GB/T 32918.4 加密和解密，密文为 GM/T 0009 的 DER，或其他库使用的原始格式 C1C3C2 和 C1C2C3（可带可不带点前的 04 前缀）。`sm2KeyExchange()` 按 GB/T 32918.3 计算密钥交换中一方的结果及其确认值。它们接受 `compatCrypto()` 能读入的 SM2 密钥，在任何运行时中都是如此：SM2 曲线上的 EC 密钥和 OpenSSL 的 SM2 类型密钥，可以是密钥对象，也可以是 `createPrivateKey` 和 `createPublicKey` 接受的形式。DER 格式的签名和密文与 OpenSSL 的格式相同，双方可以互相验签和解密（`pkeyutl`，标识用 `-pkeyopt distid:` 指定）。Node.js 的 `crypto.sign('sm3', …)` 则用空标识签名，`node:crypto` 也不能用 SM2 加密或交换密钥。

```typescript
import {compatCrypto} from '@lakutata/crypto-compat/compat'
import {sm2Decrypt, sm2Encrypt, sm2Sign, sm2Verify} from '@lakutata/crypto-compat/sm2'

const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
const signature: Buffer = sm2Sign('an order', privateKey, {userId: 'alice@example.com'})
console.log(sm2Verify('an order', signature, publicKey, {userId: 'alice@example.com'}))
console.log(sm2Decrypt(sm2Encrypt('a secret', publicKey), privateKey).toString())
```

### 在 Bun 编译的可执行文件中

`@lakutata/builder` 在每个可执行文件（及其每个 worker 线程）启动时，把这些算法加入 Bun 的 `node:crypto`。`crypto.getCiphers()` 会列出它们，`crypto.getCipherInfo()` 会给出它们的信息；OpenSSL 为 Bun 已有算法起的其他名称（`aes128`、`des3`、`id-aes128-GCM` 等）也可以使用，Bun 已有算法的对象标识符（`aes-128-cbc` 为 `2.16.840.1.101.3.4.1.2` 等）同样可以。Bun 已有的算法仍使用原生实现。CFB、OFB 模式的三重 DES 和三重 DES 密钥包装不提供：调用时抛出错误，说明是哪个算法，并建议改用 AES-GCM 或 ChaCha20-Poly1305。

可执行文件还带有 Bun 缺少的密钥类型：Ed448、X448，secp256k1、SM2 和 RFC 5639 中 224 位及以上的 brainpool 曲线（brainpoolP224r1、brainpoolP256r1、brainpoolP320r1、brainpoolP384r1、brainpoolP512r1，以及对应的 t1 曲线 brainpoolP224t1 至 brainpoolP512t1）上的 EC 密钥，以及 RSA-PSS 密钥。在 `node:crypto` 中可以生成这些密钥，并按 Node.js 对各类型支持的格式导入导出（PEM、DER、JWK，加密或不加密）。Ed448、EC 和 RSA-PSS 密钥可以签名和验签（`crypto.sign`、`crypto.verify`，Ed448 可带上下文；EC 和 RSA-PSS 还可以用 `createSign`、`createVerify`），X448 和 EC 密钥可以计算共享密钥（`crypto.diffieHellman`，EC 还可以用 `createECDH`）。Bun 能读入 DSA 密钥，但不能生成，也不能用它签名：在可执行文件中，`generateKeyPair('dsa', …)` 和 `generateKeyPairSync('dsa', …)` 可以生成 DSA 密钥（`modulusLength` 和 `divisorLength`），DSA 密钥可以用 `crypto.sign`、`crypto.verify`、`createSign` 和 `createVerify` 签名和验签，签名格式为 DER 或 IEEE P1363（`dsaEncoding`）。RSA 密钥在 `privateDecrypt` 中按 Node.js 的方式解密 PKCS #1 v1.5（`RSA_PKCS1_PADDING`），采用 OpenSSL 的隐式拒绝：填充错误的密文不会报错，而是得到一条由密钥和密文派生出的消息，从而无法借此探测填充。

`crypto.subtle` 中的 Ed448 和 X448 与 Node.js 上的用法相同：生成，按 Node.js 支持的格式导入导出，签名和验签（可带上下文），`deriveBits`、`deriveKey`、`wrapKey`、`unwrapKey` 和 `getPublicKey`。AES-OCB 在其中同样可用：`generateKey`，`importKey` 和 `exportKey`（`raw-secret` 和 `jwk`），`encrypt` 和 `decrypt`（IV 为 1 至 15 字节，标签为 64、96 或 128 位），`wrapKey`、`unwrapKey` 和 `deriveKey`。`KeyObject.from()` 和 `keyObject.toCryptoKey()` 可以在密钥对象和 CryptoKey 之间转换。

可执行文件还带有国密算法（SM2、SM3、SM4），行为与 Node.js 相同。凡是 `node:crypto` 接受摘要算法的地方，都可以用 SM3 的任一名称（`sm3`、`RSA-SM3`、`sm3WithRSAEncryption`、`1.2.156.10197.1.401`，不区分大小写）：`createHash`、`createHmac`、`crypto.hash`、`pbkdf2`、`hkdf`、签名，以及 `publicEncrypt`、`privateDecrypt` 的 `oaepHash`；`getHashes()` 会列出它，也会列出 Bun 能计算但没有列出的 `blake2s256`、`shake128` 和 `shake256`。哈希、HMAC、PBKDF2、HKDF、签名（一次性签名以及 Sign 和 Verify 对象）和 OAEP 的 `oaepHash` 还接受摘要算法的对象标识符（`sha256` 为 `2.16.840.1.101.3.4.2.1` 等）以及 OpenSSL 给它们起的其他名称（`SHA-256`、`SHA2-512/224` 等）。HMAC、PBKDF2 和 HKDF 可以基于 BLAKE2s，而 Bun 本身没有 BLAKE2s 的 HMAC（基于 SHAKE 时与 Node.js 一样报错）。Bun 自己的密钥类型签名和加密的结果与 Node.js 相同：RSA 密钥和 NIST 曲线上的 EC 密钥可以用 Node.js 接受的所有摘要签名（SM3、SHA-3、SHA-512/224、SHA-512/256、MD5、RIPEMD-160，EC 密钥还可以用 BLAKE2）；RSA 密钥还可以用 Bun 缺少的 X9.31 填充以及盐长度取最大值或自动的 PSS 签名，并可以用基于 SM3 及 Bun 拒绝的其他摘要的 OAEP 加密。在 `SM2` 曲线上生成的 SM2 密钥是 EC 密钥，用 ECDSA 签名；从 PEM 或 DER 读入的 SM2 密钥与 Node.js 上一样，是 OpenSSL 的 SM2 类型密钥：`crypto.sign('sm3', …)` 给出用户标识（ID）为空的 SM2 签名，而不是其他 SM2 工具常用的默认值 `1234567812345678`。要用生成的密钥对做 SM2 签名，先导出私钥，再把它读回来；要带标识签名，请用 `sm2Sign()`。

使用 PSS 填充而不给出 `saltLength` 的签名，盐长度取最大值（`crypto.constants.RSA_PSS_SALTLEN_MAX_SIGN`），验签时接受任意盐长度，与 Node.js 24.24 起的行为相同；对方要求固定的盐长度时，请给出 `saltLength`。

私钥可以用上表中的算法加密，也可以用 Bun 虽有、却不用于加密密钥的算法加密（ECB、CFB、OFB、CTR 和 GCM 模式的 AES，双密钥三重 DES）；每种算法的结果都与 Node.js 相同，在 Node.js 上会抛出错误的调用，这里同样抛出错误。PKCS #8 的 PBES2 接受 PBES2 有对象标识符的算法（`cipher: 'sm4-cbc'`、`'aria-256-cbc'`、`'camellia-128-ctr'` 等）：ECB、CBC、CFB（CFB1 和 CFB8 按 CFB 写入）和 OFB 模式的 AES；ECB、CBC、CFB、OFB 和 CTR 模式的 ARIA、Camellia 和 SM4；三重 DES（`des-ede`、`des-ede3-cbc`）；以及 AES 密钥包装。PKCS #1 和 SEC 1 的 PEM 接受所有带 IV 的算法。与 Node.js 一样，PEM 中用 CCM、GCM 或 OCB 加密的密钥无法读回；不带填充的密钥包装只接受长度为 8 字节倍数的数据。PBKDF2 以 HMAC-SM3 为伪随机函数的加密私钥也能读入。导出密钥、生成密钥对，以及把加密的私钥交给 `node:crypto` 中任何接受密钥的函数时都是如此，与密钥的类型无关。

Bun 缺少的那些类型的密钥，以及 Ed448、X448 和 AES-OCB 的 CryptoKey，只能在创建它们的线程中使用：把它们交给 `postMessage()`、`structuredClone()` 或 worker 的 `workerData` 时会抛出 `DataCloneError`。要在其他线程中使用某个密钥，先把它导出，再在那个线程里导入。DSA 密钥是 Bun 自己的密钥，可以像在 Node.js 上一样传给其他线程。

## API

| 导出 | 说明 |
|---|---|
| `argon2`、`argon2Sync` | Argon2（RFC 9106），与 Node.js 的 `crypto.argon2`、`crypto.argon2Sync` 相同 |
| `Argon2Algorithm`、`Argon2Parameters` | 派生的变体（`'argon2id'`、`'argon2i'`、`'argon2d'`）和输入 |
| `createCipheriv`、`createDecipheriv` | 上述算法的加密对象 |
| `Cipheriv`、`Decipheriv` | 加密对象的类：转换流，与 `node:crypto` 的相同 |
| `getCiphers`、`hasCipher`、`getCipherInfo` | 算法的名称、某个名称是否属于这些算法、算法的信息 |
| `CompatCipherInfo` | `getCipherInfo` 的结果：名称、数字标识、模式、分组大小、密钥和 IV 的长度 |
| `compatCrypto`、`CompatCrypto` | 在任何运行时中都带有这个包的算法的 `node:crypto`（也可从 `@lakutata/crypto-compat/compat` 导入） |
| `sm2Sign`、`sm2Verify` | 带签名者标识的 SM2 签名和验签 |
| `sm2Encrypt`、`sm2Decrypt` | SM2 加密和解密，密文为 DER、C1C3C2 或 C1C2C3 |
| `sm2KeyExchange` | SM2 密钥交换中一方的计算：密钥和确认值 |
| `Sm2Key`、`Sm2SignatureOptions`、`Sm2EncryptionOptions`、`Sm2KeyExchangeOptions`、`Sm2KeyExchangeResult` | 它们的密钥、选项和结果（SM2 的函数也可从 `@lakutata/crypto-compat/sm2` 导入） |

类型声明为每个声明提供了文档和示例。

## 错误

`node:crypto` 会抛出错误的调用，这里同样抛出错误。参数无效或状态不对时，错误带有 `node:crypto` 的错误码（`ERR_CRYPTO_INVALID_IV`、`ERR_CRYPTO_INVALID_KEYLEN`、`ERR_CRYPTO_INVALID_AUTH_TAG`、`ERR_CRYPTO_INVALID_STATE`、`ERR_INVALID_ARG_TYPE`、`ERR_OUT_OF_RANGE` 等）；认证失败时，`final()` 抛出 `Error: Unsupported state or unable to authenticate data`，与 OpenSSL 相同。错误信息的措辞随 Node.js 的版本变化，判断时请看调用是否抛出错误，而不是错误信息。

## 许可证

MIT。ChaCha20 的分组函数、Poly1305、Argon2、SHA-3、SHAKE、BLAKE2、SHA-512/224、SHA-512/256 和椭圆曲线来自 `@noble/ciphers`、`@noble/hashes` 和 `@noble/curves`（MIT），按发布时的原样收录。SM3 和 SM4 依照各自的标准和 sm-crypto-v2（MIT）实现；SM2 依照 GB/T 32918 和 GM/T 0009 实现；ARIA 和 Camellia 依照 RFC 5794 和 RFC 3713 实现。加密对象、密钥、`crypto.subtle` 中的 Ed448、X448 和 AES-OCB 以及报错依照 Node.js（MIT），其中一部分来自 webidl-conversions（BSD-2-Clause）和 Deno（MIT）；CCM、OCB、XTS、CFB 和 GCM 模式，DSA，PKCS #1 v1.5 的隐式拒绝，X9.31 签名，以及对解密后私钥的检查依照 OpenSSL（Apache License 2.0）。见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。