/**
 * The implementations of the keys the runtime lacks, which the patch of node:crypto loads when an input is first one
 * of their keys (the curves of noble with them)
 */
export {asymmetricKeyType, type Decryptions, decryptedInput, exportKey, exportRuntimeKey, keyDetails, keysEqual, materialOf, publicMaterial, type KeyContext} from './JsKeys.js'
export {generateDsaKeyPairHere, generateDsaKeyPairSyncHere, generateKeyPair, generateKeyPairSync, generateRuntimeKeyPair, generateRuntimeKeyPairSync, type GenerationNatives, type RuntimeGenerationNatives} from './KeyGeneration.js'
export {checkDsaDigest, dsaKeyOf, type DsaNatives, dsaSignDigest, dsaVerifyDigest, runtimeVerifiesDsa} from './Dsa.js'
export {checkVerifyObjectSignature, digestLength, nativeSignDigest, type NativeSigningKey, nativeVerifyDigest, signData, signDigest, verifyData, verifyDigest, type SignatureNatives, type SignatureOptions} from './Signatures.js'
export {oaepDecrypt, oaepEncrypt, pkcs1Decrypt} from './RsaEncryption.js'
export {computeEcdhSecret, convertEcdhKey, ecdhPrivateKey, ecdhPublicKey, type EcdhState, generateEcdhKeys, pointFormat, setEcdhPrivateKey, setEcdhPublicKey, sharedSecret} from './KeyAgreement.js'
export {type KeyMaterial} from './KeyFormats.js'
export {createWebCrypto, type CryptoKeyState, type WebCryptoHost, type WebCryptoOperations} from './WebCrypto.js'
