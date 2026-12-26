# Third-party notices

Parts of `@lakutata/crypto-compat` come from the third-party projects listed below. Their files are included as they
are published (`src/vendor`, with their versions and SHA-256 digests in `src/vendor/README.md`; in the files of
@noble/curves, the imports of @noble/hashes point to the included copies); the original copyright notices and license
terms are reproduced here as required.

## @noble/ciphers 2.5.0

The ChaCha20 block function and Poly1305 of ChaCha20-Poly1305 and ChaCha20: `src/vendor/noble-ciphers` (`utils.ts`,
`_arx.ts`, `_poly1305.ts`, `chacha.ts`).

```
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)
Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## @noble/hashes 2.5.1

Argon2; the digests SHA-3, SHAKE, BLAKE2b, BLAKE2s, SHA-512/224 and SHA-512/256 of the package and HMAC on them
(`src/lib/hashes/Hashes.ts`, `src/lib/hashes/Kdf.ts`); and the hashes the curves of @noble/curves use (SHA-2, SHA-3,
HMAC, BLAKE-512, BLAKE2s): `src/vendor/noble-hashes` (`utils.ts`, `_u64.ts`, `_md.ts`, `_blake.ts`, `blake1.ts`,
`blake2.ts`, `argon2.ts`, `sha2.ts`, `sha3.ts`, `hmac.ts`).

```
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## @noble/curves 2.5.2

The elliptic curves Ed448, X448, secp256k1, brainpoolP256r1, brainpoolP384r1 and brainpoolP512r1; SM2 and the other
brainpool curves are built on these files from their parameters, and the signatures, the encryption and the key exchange
of SM2 (`src/lib/sm2/Sm2.ts`) compute on them: `src/vendor/noble-curves` (`utils.ts`, `abstract/modular.ts`,
`abstract/curve.ts`, `abstract/edwards.ts`, `abstract/montgomery.ts`, `abstract/weierstrass.ts`, `abstract/der.ts`,
`abstract/fft.ts`, `abstract/frost.ts`, `abstract/hash-to-curve.ts`, `abstract/oprf.ts`, `ed448.ts`, `secp256k1.ts`,
`misc.ts`).

```
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## sm-crypto-v2 2.0.2

The compression function of SM3 (`src/lib/hashes/Sm3.ts`) and the rounds and the key schedule of SM4
(`src/lib/ciphers/Sm4.ts`) follow GB/T 32905-2016, GB/T 32907-2016 and the implementations of sm-crypto-v2.

Modifications: rewritten in TypeScript; SM3 on the Merkle–Damgård base of @noble/hashes, SM4 with tables of its round
function.

```
Copyright © 2018 june01

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Node.js 24.11.1

The cipher objects and the checks of the arguments: `src/lib/ciphers/Ciphers.ts`, from `lib/internal/crypto/cipher.js`
(`Cipheriv`, `Decipheriv`, `createCipheriv`, `getCipherInfo`) and `lib/internal/crypto/keys.js` (the keys taken);
`src/lib/ciphers/ChaCha20.ts`, `src/lib/ciphers/AesModes.ts`, `src/lib/ciphers/AesOcb.ts`, `src/lib/ciphers/AesXts.ts`
and `src/lib/ciphers/Gcm.ts`, the states of `src/crypto/crypto_cipher.cc` (`CipherBase`); the errors:
`src/lib/internal/NodeErrors.ts` and `src/lib/ciphers/CipherErrors.ts`, from `lib/internal/errors.js` and
`lib/internal/validators.js`. The keys: `src/lib/keys/KeyEncodings.ts` and `src/lib/keys/JsKeys.ts`, from
`lib/internal/crypto/keys.js` (`parseKeyFormat`, `parseKeyType`, `parseKeyEncoding`, `prepareAsymmetricKey`,
`getKeyObjectHandleFromJwk`, the `export()` of `PublicKeyObject` and `PrivateKeyObject`);
`src/lib/keys/KeyGeneration.ts`, from `lib/internal/crypto/keygen.js` (`createJob`, `parseKeyEncoding`); the checks of
the arguments of `sign`, `verify`, the Sign and Verify objects, `diffieHellman` and the RSA encryption in
`src/lib/KeyPatch.ts` and `src/lib/keys/KeyAgreement.ts`, from `lib/internal/crypto/sig.js` (`signOneShot`,
`verifyOneShot`, `Sign.prototype.sign`, `Verify.prototype.verify`), `lib/internal/crypto/diffiehellman.js` and
`lib/internal/crypto/cipher.js` (`rsaFunctionFor`). The hash objects of the digests of the package (SM3, SHA-3, SHAKE,
BLAKE2) and PBKDF2 and HKDF on them: `src/lib/hashes/Hashes.ts`, from `lib/internal/crypto/hash.js` (`Hash`, `Hmac`,
`hash`), `lib/internal/crypto/pbkdf2.js` and `lib/internal/crypto/hkdf.js`. Ed448, X448 and AES-OCB in `crypto.subtle`:
`src/lib/keys/WebCrypto.ts`, from `lib/internal/crypto/webcrypto.js` (the methods of `SubtleCrypto`,
`SubtleCrypto.supports`), `lib/internal/crypto/cfrg.js`, `lib/internal/crypto/aes.js`, `ecdhDeriveBits` of
`lib/internal/crypto/diffiehellman.js`, the `toCryptoKey()` of the key objects of `lib/internal/crypto/keys.js` and the
checks of the usages of `lib/internal/crypto/ec.js`, `rsa.js`, `ml_dsa.js` and `ml_kem.js`; `src/lib/keys/WebIdl.ts`,
from `lib/internal/crypto/webidl.js` (with the dictionaries `AesKeyGenParams` and `AeadParams`),
`lib/internal/webidl.js` and `lib/internal/crypto/util.js` (`normalizeAlgorithm`, the definitions of the algorithms,
`getKeyLength`). Node.js adapted those conversions from webidl-conversions and Deno, and `normalizeAlgorithm` from Deno
(`ext/crypto/00_crypto.js`): their notices follow.

Modifications: rewritten in TypeScript, on implementations of the ciphers and the keys in JavaScript instead of OpenSSL.

Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## webidl-conversions (through Node.js)

The conversions of the arguments of SubtleCrypto in `src/lib/keys/WebIdl.ts`, ported from `lib/internal/crypto/webidl.js`
of Node.js 24.11.1, which adapts them from https://github.com/jsdom/webidl-conversions.

```
The BSD 2-Clause License

Copyright (c) 2014, Domenic Denicola
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Deno (through Node.js)

The conversions of the arguments of SubtleCrypto and the normalization of the algorithms in `src/lib/keys/WebIdl.ts`,
ported from `lib/internal/crypto/webidl.js` and `lib/internal/crypto/util.js` of Node.js 24.11.1, which adapt them from
https://github.com/denoland/deno.

```
MIT License

Copyright 2018-2026 the Deno authors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## OpenSSL

The CCM mode of AES-CCM and ARIA-CCM: `src/lib/ciphers/AesModes.ts` (`Ccm128`, `CcmCipher`), derived from
`crypto/modes/ccm128.c` (`CRYPTO_ccm128_setiv`, `CRYPTO_ccm128_aad`, `CRYPTO_ccm128_encrypt`, `CRYPTO_ccm128_decrypt`,
`CRYPTO_ccm128_tag`) and from the CCM provider of `providers/implementations/ciphers/ciphercommon_ccm.c` as OpenSSL 3.0
to 3.5 have it, so that its sequences of calls give what `node:crypto` gives.

Modifications: translated to TypeScript; the AES blocks are computed by the native AES of the runtime (ECB for a block,
CBC and CTR for the full blocks of a message), the ARIA blocks in JavaScript.

The other modes of the ciphers: `src/lib/ciphers/AesOcb.ts`, derived from `crypto/modes/ocb128.c` and the OCB provider
of `providers/implementations/ciphers/cipher_aes_ocb.c`; `src/lib/ciphers/AesXts.ts`, from `CRYPTO_xts128_encrypt` of
`crypto/modes/xts128.c` and the checks of `providers/implementations/ciphers/cipher_aes_xts.c`; `src/lib/ciphers/Gcm.ts`,
from `crypto/modes/gcm128.c` and `providers/implementations/ciphers/ciphercommon_gcm.c`; `src/lib/ciphers/BlockModes.ts`,
the padding of ECB and CBC from `ossl_cipher_generic_block_update` and `ossl_cipher_generic_block_final` of
`providers/implementations/ciphers/ciphercommon.c`, and CFB, CFB1, CFB8, OFB and CTR from `CRYPTO_cfb128_encrypt`,
`CRYPTO_cfb128_1_encrypt`, `CRYPTO_cfb128_8_encrypt`, `CRYPTO_ofb128_encrypt` and `CRYPTO_ctr128_encrypt` of
`crypto/modes`; so that their sequences of calls give what `node:crypto` gives.

Modifications: translated to TypeScript; the AES blocks are computed by the ECB of the runtime, the blocks of SM4, ARIA
and Camellia in JavaScript.

DSA: `src/lib/keys/Dsa.ts`, its signatures from `dsa_do_sign` and `dsa_do_verify` of `crypto/dsa/dsa_ossl.c`, the
digests it takes from the DSA signature of the default provider (`dsa_setup_md` of
`providers/implementations/signature/dsa_sig.c`), and the sizes and the errors of its generation from the DSA key
management of the default provider (`providers/implementations/keymgmt/dsa_kmgmt.c`) and
`crypto/ffc/ffc_params_generate.c`.

Modifications: translated to TypeScript; the primes are generated by the runtime, the keys read and written by it.

The decryption of RSAES-PKCS1-v1_5 with the implicit rejection: `pkcs1Decrypt` of `src/lib/keys/RsaEncryption.ts`, from
`ossl_rsa_padding_check_PKCS1_type_2` and `ossl_rsa_prf` of `crypto/rsa/rsa_pk1.c` and the derivation of the key of the
implicit rejection (`derive_kdk`) of `crypto/rsa/rsa_ossl.c`. The signatures of X9.31: `x931Sign` and `x931Verify` of
`src/lib/keys/Signatures.ts`, from `RSA_padding_add_X931`, `RSA_padding_check_X931` and `RSA_X931_hash_id` of
`crypto/rsa/rsa_x931.c`, and the choice between the result and its complement to the modulus of
`rsa_ossl_private_encrypt` and `rsa_ossl_public_decrypt` of `crypto/rsa/rsa_ossl.c`.

Modifications: translated to TypeScript; the RSA operation is the runtime's (without padding).

The checks of a PrivateKeyInfo decrypted with a wrong passphrase: `privateKeyInfoError` of
`src/lib/keys/KeyEncryption.ts`, which follows the DER decoder of OpenSSL on the template of `PKCS8_PRIV_KEY_INFO`
(`crypto/asn1/p8_pkey.c`): `ASN1_get_object` and `asn1_get_length` of `crypto/asn1/asn1_lib.c`, the template decoder
of `crypto/asn1/tasn_dec.c` (`asn1_item_embed_d2i`, `asn1_d2i_ex_primitive`, `asn1_check_tlen`, `asn1_collect`,
`asn1_find_end`, `asn1_ex_c2i`) and the checks of the contents of `crypto/asn1/a_int.c`, `a_object.c` and
`a_bitstr.c`, so that it gives the errors OpenSSL gives.

Modifications: translated to TypeScript, reduced to the checks (no structure is built).

The legacy encryption of the PEM blocks in `src/lib/keys/KeyEncryption.ts`, which follows `PEM_do_header` of
`crypto/pem/pem_lib.c`.

Modifications: translated to TypeScript; the ciphers and MD5 are those of the runtime, or of this package where the
runtime lacks them.

Copyright 2011-2026 The OpenSSL Project Authors. All Rights Reserved.

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "{}"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright {yyyy} {name of copyright owner}

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
