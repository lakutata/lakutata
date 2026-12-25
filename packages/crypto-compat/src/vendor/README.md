# Vendored sources

The files below are copied from the npm packages named, so that the audited text is the one compiled (their `.ts`
import specifiers are rewritten to `.js` by the compiler: `rewriteRelativeImportExtensions`). They are not linted.
`scripts/vendor.mjs` copies them from the unpacked packages and prints this table.

The copies are byte for byte but one change, in the files of @noble/curves: the imports of @noble/hashes in their
import and export statements (`'@noble/hashes/sha2.js'`) become relative paths to the vendored copies
(`'../noble-hashes/sha2.ts'`, `'../../noble-hashes/sha2.ts'` from `abstract/`). The SHA-256 below is the one of the
upstream file; Vendor.spec checks it after undoing that change. To upgrade a package, run the script with its new
version and update this table.

| File | Package | SHA-256 |
|---|---|---|
| `noble-ciphers/utils.ts` | @noble/ciphers 2.5.0 (`src/utils.ts`) | `19f1407687d9a4159cf4644e6c20b9b8893e19aade079f61d64f0d0b02436a79` |
| `noble-ciphers/_arx.ts` | @noble/ciphers 2.5.0 (`src/_arx.ts`) | `4fd9e855366350b60ceed2d0fe0958217275b4d307a04959cb5ca466097c7e26` |
| `noble-ciphers/_poly1305.ts` | @noble/ciphers 2.5.0 (`src/_poly1305.ts`) | `ac4878e34caa239eba841d480166818e4d17008fc8202d392ccbb6fa74e2d70d` |
| `noble-ciphers/chacha.ts` | @noble/ciphers 2.5.0 (`src/chacha.ts`) | `2e24fc542a388b93f1d64a2b6ac1d791cfa5757ba2a6bdf953dc4bbeaec57148` |
| `noble-hashes/utils.ts` | @noble/hashes 2.5.1 (`src/utils.ts`) | `78286be48554cb8f38b59bebe027cb5811e94a69b9b11047a319f9cba3088c88` |
| `noble-hashes/_u64.ts` | @noble/hashes 2.5.1 (`src/_u64.ts`) | `db5d0648ef6f0628b0e088fa5395548a9e39ddc60045010bb6d66351b804b080` |
| `noble-hashes/_md.ts` | @noble/hashes 2.5.1 (`src/_md.ts`) | `851a5b0bd39137c4344c2a572fe00c2614205cad3e3201779538b82794b0573e` |
| `noble-hashes/_blake.ts` | @noble/hashes 2.5.1 (`src/_blake.ts`) | `82e8f60b70fab63b8f51f7ac095a94018af279a242e0918d6c037d30ad642050` |
| `noble-hashes/blake1.ts` | @noble/hashes 2.5.1 (`src/blake1.ts`) | `9fe0a1961f1c3d52ce95da4188ab55c31be959c66886db42487367f406d19601` |
| `noble-hashes/blake2.ts` | @noble/hashes 2.5.1 (`src/blake2.ts`) | `64267b32a81e5bb811769ea91e9ed011861c4f5a6833b84d924016749563f778` |
| `noble-hashes/argon2.ts` | @noble/hashes 2.5.1 (`src/argon2.ts`) | `8fb2b6108ee11463961c934c557fb628391dc17bed51c4a6e1bcc6eb94c97c15` |
| `noble-hashes/sha2.ts` | @noble/hashes 2.5.1 (`src/sha2.ts`) | `e6190ced9f17e4e6b933d279b44684182126cec4ac413d0c195bf892c19cc910` |
| `noble-hashes/sha3.ts` | @noble/hashes 2.5.1 (`src/sha3.ts`) | `8ea55c9ebda1564f5bb30184eec49d2c1f03b2259f8adb7e852be4d0ffc2ee3a` |
| `noble-hashes/hmac.ts` | @noble/hashes 2.5.1 (`src/hmac.ts`) | `be4487d213b0df8cd4ec91f5eb5948b20411bd88931fa073abe7a02c07ac3b9c` |
| `noble-curves/utils.ts` | @noble/curves 2.5.2 (`src/utils.ts`) | `683ecda7b431842b1083cb1eac8e062ed61eb5d6a8be4599d12cf762a4b9b382` |
| `noble-curves/abstract/modular.ts` | @noble/curves 2.5.2 (`src/abstract/modular.ts`) | `9f387f05142b7c601f5c5702521a6ec73394622460d1b2f226724f4b57f48e96` |
| `noble-curves/abstract/curve.ts` | @noble/curves 2.5.2 (`src/abstract/curve.ts`) | `784c98fbbfbf5af41c78c1154f69511e6d9d2dc8bab7a40482a85dcd456bd845` |
| `noble-curves/abstract/edwards.ts` | @noble/curves 2.5.2 (`src/abstract/edwards.ts`) | `983fa8378cc30f1529316204b804f765867b5bb2d57236489e5c4a8863449151` |
| `noble-curves/abstract/montgomery.ts` | @noble/curves 2.5.2 (`src/abstract/montgomery.ts`) | `1e8f143fa8890e2fc5f366ccf54c38b25576244f6fc9dc578c12783a07efe007` |
| `noble-curves/abstract/weierstrass.ts` | @noble/curves 2.5.2 (`src/abstract/weierstrass.ts`) | `c63b5180c5447693467e714d793b39fd654756bfb303f0159358956e64a850cd` |
| `noble-curves/abstract/der.ts` | @noble/curves 2.5.2 (`src/abstract/der.ts`) | `fc69a3e6c2477ed00e081e05949836473381bf936a6d8a8a4cbfa74e729aac8d` |
| `noble-curves/abstract/fft.ts` | @noble/curves 2.5.2 (`src/abstract/fft.ts`) | `044da4446c3ce7b4dc015eb2b8ca48b6b0a7e47d33cf839502bbafb86ac0e71e` |
| `noble-curves/abstract/frost.ts` | @noble/curves 2.5.2 (`src/abstract/frost.ts`) | `140c4517d5a9e7a7555a00930447f4195a3b9d69d62254d1440106e46b15cc26` |
| `noble-curves/abstract/hash-to-curve.ts` | @noble/curves 2.5.2 (`src/abstract/hash-to-curve.ts`) | `e0f375f4f454c8f9be2e6ea27344ede940a4a8e58da84465b7ce8a8d47de65ea` |
| `noble-curves/abstract/oprf.ts` | @noble/curves 2.5.2 (`src/abstract/oprf.ts`) | `3f6c11348297c9e0ceba74dc4878e8493f9637846183699f61c19f87e2b02288` |
| `noble-curves/ed448.ts` | @noble/curves 2.5.2 (`src/ed448.ts`) | `5127f4656148b633cb09050d82dddc520a1822698c8b7412b9d5721a63f9e37f` |
| `noble-curves/secp256k1.ts` | @noble/curves 2.5.2 (`src/secp256k1.ts`) | `9e485f6b7ba0a6cc067776789bae6c14bab7a423493a0b2a8f65041a0623357d` |
| `noble-curves/misc.ts` | @noble/curves 2.5.2 (`src/misc.ts`) | `af713101f8b7e4cc851849ccea937636f89e3fff268d8d705cbd24073036818d` |
