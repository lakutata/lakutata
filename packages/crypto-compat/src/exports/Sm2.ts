/**
 * SM2 of GB/T 32918 (GM/T 0003) in every runtime: the signatures with the identifier of the signer, the encryption and
 * the key exchange, without loading the ciphers and the keys before they are needed
 */
export {sm2Decrypt, sm2Encrypt, sm2KeyExchange, sm2Sign, sm2Verify, type Sm2EncryptionOptions, type Sm2Key, type Sm2KeyExchangeOptions, type Sm2KeyExchangeResult, type Sm2SignatureOptions} from '../lib/sm2/Sm2.js'
