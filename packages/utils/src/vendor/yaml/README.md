# yaml 2.9.1

The TypeScript sources of [yaml](https://github.com/eemeli/yaml) 2.9.1 (ISC, see `LICENSE`), the `src` directory of its
tag `v2.9.1` without `cli.ts` and `test-events.ts`, copied byte for byte so that the text compiled is the published one
(their `.ts` import specifiers are rewritten to `.js` by the compiler: `rewriteRelativeImportExtensions`). They are not
linted. `YAML` (`src/lib/helpers/YAML.ts`) reads the syntax with them and makes the values itself. To upgrade, copy the
`src` directory of the new tag the same way, update this table and run the tests of utils (`YAML.spec` checks the
table).

| File | SHA-256 |
|---|---|
| `compose/compose-collection.ts` | `9846e0279cc4e63e22736c5443e152298d9e87f17515355aa6101e3f1d9b091a` |
| `compose/compose-doc.ts` | `437b289476b5256b2f9eb64a9ea40bd96056a6e241830ec0eead67398d7f4ef6` |
| `compose/compose-node.ts` | `d303028bdf4f6bb6f1d71679bb4bffeb7a3123f01f062a369deb7ca0a988dce0` |
| `compose/compose-scalar.ts` | `4b56cf46cf950088125ecbd07f2f1ce857305f426f1d6479a51a5f871f322cb6` |
| `compose/composer.ts` | `f82f0f35f85ecaf80da4f88566c680622ae67feee31ae3556732ad37667cf299` |
| `compose/resolve-block-map.ts` | `db8f068e7c0f5bb74cb80a558a83e7df5ea91e584641fd7a335aa008eace300e` |
| `compose/resolve-block-scalar.ts` | `51a9c85a5dd88d3ee45d41c88d76b9cfd24d457f06a0915295463d84e32dff40` |
| `compose/resolve-block-seq.ts` | `4d7a391b034420531498d20e86379e332f450d90bbbe0a1b406beffdcd1ff60c` |
| `compose/resolve-end.ts` | `9b3e56640d624adeb3df4b2d6aa569ff541ee3d4902208d53d348414beb8e494` |
| `compose/resolve-flow-collection.ts` | `41b15b13645d7609707bd396d36ec3ceed31cef4411264d610a698cbbd7b5f30` |
| `compose/resolve-flow-scalar.ts` | `f583d578daaeddfa8cf454c7f650c6c7638d093310977bf9f29b79d5cba82144` |
| `compose/resolve-props.ts` | `fa9f959f21e63eab0151467c46868fd1b49c080f1e2b2991eaec6de389a5da71` |
| `compose/util-contains-newline.ts` | `babc11ad4aec28e2feca6e45a9d1d610f5647950e62376acb528b3fc5de42d0b` |
| `compose/util-empty-scalar-position.ts` | `99430353fe064b5e524dc3b6a73cce5579a1ccfb6723adbe7b9e87612be752fb` |
| `compose/util-flow-indent-check.ts` | `36e44d522d81899fc29e5c2fd464b1fcca5c5419f37e13a37e6361f80c7e81c8` |
| `compose/util-map-includes.ts` | `11279d57e3fcbd347eacc6ee4627e80f9782e10e65d3a1607d964610e489a5a4` |
| `doc/Document.ts` | `64b2d388c9d7970a96903afb371900f4546ada1702d904393f2f18c09c74d934` |
| `doc/anchors.ts` | `e994e66a5059e8db978b8e0e4fc81a4585b6c1fc80d86c00a93ff61bc004eae0` |
| `doc/applyReviver.ts` | `071a33e5e931cc56f08c4166bc10e487ce693fc0a7854f13d8b146a9d85ab1dd` |
| `doc/createNode.ts` | `c5bbc871c3ea9c0ed0a1d7e028634a8c2a2fcabbb28f01bd1f9a33db637593b7` |
| `doc/directives.ts` | `3b7b3567e01ce07938a3f943be2d7a735fd8a14669997dc5bf02eb1d79142da8` |
| `errors.ts` | `f53386c16360887008e24db1928d9d8fc234eb0288ecb2b28ce9b512929cd511` |
| `index.ts` | `198a152f6a2be41c4f3b44436bb91003ee9f4d97c668aa439b94bd1d3729b576` |
| `log.ts` | `1f27319d41b781d64f66b1dc8fce3b56d4e9026c0eaaaa0cdcc7cbd7883e6acf` |
| `nodes/Alias.ts` | `3d0a2c1805fb1e88dc332d2390cfa3704568a46e906b1a01166f8f36c1f6e16c` |
| `nodes/Collection.ts` | `3271285b9c9984d834b4893c374cb1e4ce24b2e69e2e8eaa510ed137c262e1cc` |
| `nodes/Node.ts` | `2ee85c90a44bc672a4646a6f692c55ac36132214c03b6ec8a6dde88d9c47b585` |
| `nodes/Pair.ts` | `e55e44f6e804e41bf3221784facf4b4ae79647ac7d76a760dd636525ae629e1f` |
| `nodes/Scalar.ts` | `9b3aa03a8490658cafed45c855d9ac27ae8fabf348e2c4045787e30527f48a9e` |
| `nodes/YAMLMap.ts` | `b13535633f411c1a7d84155ac5274e386bea28333b454c1d9a06ec325d50cd05` |
| `nodes/YAMLSeq.ts` | `4970e2678868cfbb782a07553c87e73ababb1bc1f52156d0efaf4b90bd87c02f` |
| `nodes/addPairToJSMap.ts` | `ec8c69ec4965aa9ba93654eae613adf627b3a24399cb0cb3db568ad6375c11b4` |
| `nodes/identity.ts` | `0580d865a51573f937d636de60d435d62a1433fdb3c854ac847e3ae1a25087fe` |
| `nodes/toJS.ts` | `0ce25a01421d769ec9505be8a3e4d055ffa9ad86cf141412d61fc2d248fa6de1` |
| `options.ts` | `d86eb6b3b0bdb3c830b25fcd6353146b83f626f3da4fddbffecbfd68d49c45f3` |
| `parse/cst-scalar.ts` | `197486d731f73820ea948772d03316f90351d1b94e7e5539380e3f15ee09f165` |
| `parse/cst-stringify.ts` | `8307375dc102377a65e33a3828bc547366b40ec9718ba8c27da2061bd6b5893a` |
| `parse/cst-visit.ts` | `8ca68ffc11e50bfb7431d67bb427e1b66e2eec1015e5447cff865ac626307a72` |
| `parse/cst.ts` | `064b5e0505d2fe275b1d022efbdd71d6a6c288886599f70475eb57dfdcfe3b92` |
| `parse/lexer.ts` | `727797a033147b92e33f13983369d2c80757726399b3b87672d79714207bb409` |
| `parse/line-counter.ts` | `92a263741d979b380866221832a0a56d760013555acafa89e9638b48a461dcd6` |
| `parse/parser.ts` | `7396b02a890335f8c482d7d7cea5587e9d8dff4908377b96ddffc1b9b8c85a34` |
| `public-api.ts` | `d5cccbf81f243e0587089835dd2163bfe8c67dbedf366a71ae783cef766cf0c9` |
| `schema/Schema.ts` | `889d5f53295605c74bfc8e7382b0365f5d9d043beb6cc0033f83c9820e82e727` |
| `schema/common/map.ts` | `144488c89b7290c84132ba277a9446cd67bd2adf44fcfd1bbd7b67b7b8d2c64d` |
| `schema/common/null.ts` | `d355f26c649494f41f8d3bdd5df0f07919a74c40fd09148a8902e0dc28df886b` |
| `schema/common/seq.ts` | `8825a0d2413ae94cc4edd9974f836f68aac0e3334e1c7f4fbc924436002038f9` |
| `schema/common/string.ts` | `f13e48c18a349c683710332b4dd3682c8654eb2202d509146f0829908ef8a468` |
| `schema/core/bool.ts` | `c45f336deffc644b0794d664a19029e12c9c0734bc11c727801e95f2654742d3` |
| `schema/core/float.ts` | `f35d682e60aadff5eeeb2e74eb04dfcd58664cb91cdfa33e4afa383a6fda6948` |
| `schema/core/int.ts` | `594655a9e7fa5479443e1d54e535eb80689c76ffeb9d3872802ca8dce592589a` |
| `schema/core/schema.ts` | `9c591b9140a1cd49f7691689c4ebabc3424a0e827b188338c47486485a816c43` |
| `schema/json-schema.ts` | `80abd7ddf7572fd0f3134039ffe06d22b040cdaf0829cddc1e0090871c2cff4e` |
| `schema/json/schema.ts` | `999bdc60e9053d72fd9d9c490172f2427c7c0883a6ff0aa0eec6538b6acbe816` |
| `schema/tags.ts` | `40b798f80553a128a8adacb7fac16b859a845a389dcb4cb2a61a57d181bd1367` |
| `schema/types.ts` | `335b9f9b1191ff1a11439c71fed5d62cbfdd53b41e170785701a35ac4fc8fecc` |
| `schema/yaml-1.1/binary.ts` | `bfc494c99609cb78b747281b926c18453bc60e73b582c4281e3dd9ea92ed16ce` |
| `schema/yaml-1.1/bool.ts` | `93b044705523635b79b7de2b0e328df974349efc7ebab2e320850e788542a029` |
| `schema/yaml-1.1/float.ts` | `9750f79a43ba968245b983e2cb33b09904252ce6d424337210adb48d02f5ae67` |
| `schema/yaml-1.1/int.ts` | `5319ce6e9b7e70d8e71ba72afa8179e5d601b545c661db81eef1f1cd72c38f5c` |
| `schema/yaml-1.1/merge.ts` | `e102203386a4759595aeddb522a72f3130e2daf7b646e84dfb3df7c4eec8acd8` |
| `schema/yaml-1.1/omap.ts` | `79e0abbd2a7da9eac4bb0b6e60e9e200524edbd8c4d8a764c0bf29590abe7c88` |
| `schema/yaml-1.1/pairs.ts` | `aa8df5d3f7c755f74f09a6b422172ed3797bb1bf1ba0419f375393e267050607` |
| `schema/yaml-1.1/schema.ts` | `c7b100572c15a16d869088b73500ee27fe89415ce7fe073ea90131f4afc7fe0c` |
| `schema/yaml-1.1/set.ts` | `2327b5817d2779c3435708c73e1f59fd4fb532b0746650427d721bd5bd8d8276` |
| `schema/yaml-1.1/timestamp.ts` | `cb8e05c34fbd300fb0bc3faa07a1a7c443e4ca3508a016a17eb3c236d4122195` |
| `stringify/foldFlowLines.ts` | `20e2179a5bf3a3019b8bd40ad09a9b82f59c0a1c3da28464c53c5089c5c89096` |
| `stringify/stringify.ts` | `f496c3b5994d06a6a4d1d342975e1557d0a70f143b349b5c8e6587679739ca74` |
| `stringify/stringifyCollection.ts` | `34387b05c734e2f3562bd77cd83e053009c0c94f93924c4b09fee93b9c176123` |
| `stringify/stringifyComment.ts` | `f5edadfa8d5203670e95ca59bab31372b8978fa2c462cb2b1a0c8c8738909299` |
| `stringify/stringifyDocument.ts` | `0a7101dd863100b14b68819c7422ab7b83efa24a2998322105025d4de2cf7f0e` |
| `stringify/stringifyNumber.ts` | `64be9a2d9cc023c00fa91e65708af2e4407de7c6ce0715fd18b8f18743ad0d20` |
| `stringify/stringifyPair.ts` | `244bfff2d284e68666d3b8c6352895ff327c589235767b17a9a139625543a4d9` |
| `stringify/stringifyString.ts` | `badac28dac2f8df4cff74c9ad15a11a942f3312510efcf50dd1444959e26cd02` |
| `util.ts` | `1c61d8968bb31b54394bf757875ab7c52ed345b605bef9f08c2b90f4ba20ebec` |
| `visit.ts` | `5d96745276f8a761cf00e8f9aeaf1c4e9b60d004be21de979fcf58f45f13e508` |
