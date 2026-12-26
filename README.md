<div align="center">

<img src="packages/lakutata/assets/logo.svg" alt="Lakutata" width="128">

# Lakutata

An IoC application framework for Node.js and TypeScript

[Website](https://lakutata.com) · [Getting started](https://lakutata.com/guide/GettingStarted) ·
[Examples](https://lakutata.com/examples/) · [API reference](https://lakutata.com/api/) · [中文](README.zh-CN.md)

![npm](https://img.shields.io/npm/v/lakutata?logo=npm)
![node](https://img.shields.io/node/v/lakutata?logo=nodedotjs)
![license](https://img.shields.io/npm/l/lakutata)

</div>

Lakutata provides web services, command-line tools, desktop (Electron, NW.js) applications and embedded devices with one
programming model. An application is a tree of objects (components, providers, controllers) that a container creates;
DTOs validate object options and action input; and transports expose the controllers over HTTP (Express, Fastify), the
command line (Commander), service calls (HTTP, Socket.IO, JSON-RPC 2.0, gRPC, NATS, Electron IPC, NW.js, React Native),
MCP, D-Bus, schedules and message queues. One controller method can serve several of them at the same time.

## Quick start

```bash
npx @lakutata/cli create --name my-app
cd my-app
npm run dev
# in another terminal
curl 'http://localhost:8080/example?name=you'     # {"message":"Hello, you!"}
```

Lakutata requires Node.js 18.10 or later (`>=18.10.0`). The `lakutata create` templates provide a web service, a
command-line tool, an HTTP API with a React, Vue, Next.js or Nuxt interface, or an Electron or NW.js desktop
application. An application written manually looks like this:

```typescript
import {Application, DTO} from 'lakutata'
import {buildEntrypoints, Controller} from 'lakutata/com/entrypoint'
import {GET, ServiceAction} from 'lakutata/decorator/ctrl'
import {Expect} from 'lakutata/decorator/dto'
import {expressHTTPEntrypoint} from 'lakutata/adapter/express'

class GreetDTO extends DTO {
    @Expect(DTO.String().optional().default('world'))
    public name: string
}

class GreetController extends Controller {
    //GET /greet?name=you, and the service action {cmd: 'greet', name: 'you'}
    @GET('/greet', GreetDTO)
    @ServiceAction({cmd: 'greet'}, GreetDTO)
    public async greet(input: GreetDTO): Promise<{ message: string }> {
        return {message: `Hello, ${input.name}!`}
    }
}

Application.run(() => ({
    id: 'com.example.greeter',
    name: 'Greeter',
    components: {
        entrypoint: buildEntrypoints({
            controllers: [GreetController],
            http: expressHTTPEntrypoint({port: 8080})
        })
    },
    bootstrap: ['entrypoint']
}))
```

## Packages

`lakutata` is the framework: it re-exports most of the packages below under its subpaths (`lakutata/com/database`,
`lakutata/adapter/express`…), so an application usually installs it alone, plus the drivers and adapters it uses.

| Package | What it provides | In `lakutata` |
|---|---|---|
| [`lakutata`](packages/lakutata) | The framework, with the `log` and `entrypoint` components preset | |
| [`@lakutata/core`](packages/core) | Applications, objects, dependency injection, DTO validation | yes |
| [`@lakutata/entrypoint`](packages/entrypoint) | Controllers and their transports: HTTP, command line, service calls, schedules | yes |
| [`@lakutata/logger`](packages/logger) | The logger (JSON lines compatible with pino) | yes |
| [`@lakutata/utils`](packages/utils) | `Time` and helper functions | yes |
| [`@lakutata/orm`](packages/orm) | Databases on TypeORM, an embedded MongoDB, migrations | yes |
| [`@lakutata/cache`](packages/cache) | A cache over memory, files, Redis, Memcache, MongoDB, SQLite, PostgreSQL or MySQL | yes |
| [`@lakutata/mutex`](packages/mutex) | Locks shared between processes and instances | yes |
| [`@lakutata/queue`](packages/queue) | Message queues over memory, Redis, NATS, RabbitMQ or Kafka | yes |
| [`@lakutata/i18n`](packages/i18n) | Messages in several languages (ICU MessageFormat) | yes |
| [`@lakutata/security`](packages/security) | Password hashing, HMAC, encryption (AES-GCM, ChaCha20-Poly1305, SM4), digests, signatures, key agreement and SM2 in every runtime, CSRF tokens and cookies | yes |
| [`@lakutata/monitor`](packages/monitor) | CPU, memory, event loop and HTTP request monitors | yes |
| [`@lakutata/docker`](packages/docker) | Docker images, containers and networks | yes |
| [`@lakutata/containerd`](packages/containerd) | containerd without Docker, for embedded Linux devices | yes |
| [`@lakutata/nats`](packages/nats) | NATS messaging and service calls over NATS | no |
| [`@lakutata/grpc`](packages/grpc) | A gRPC client and server, and service calls over gRPC | no |
| [`@lakutata/dbus`](packages/dbus) | D-Bus services and clients | no |
| [`@lakutata/mcp`](packages/mcp) | Model Context Protocol tools, resources and prompts | no |
| [`@lakutata/webrtc`](packages/webrtc) | WebRTC in TypeScript: signaling, a TURN server, a media server (SFU), WHIP and WHEP, peer connections, service actions called through data channels, a browser client | no |
| [`@lakutata/ffi`](packages/ffi) | Native libraries: the C functions in `.so`, `.dylib` and `.dll` files, declared with the C declarations from their headers | no |
| [`@lakutata/math`](packages/math) | Mathematics: symbolic computation (equations, derivatives, integrals, limits, simplification) and numerical computation (matrices, statistics, decimals of any precision) in a native addon | no |
| [`@lakutata/barcode`](packages/barcode) | Barcodes and QR codes: 32 formats generated (PNG, SVG, pixels) and read from images, in a native addon | no |
| [`@lakutata/netif`](packages/netif) | Network interfaces: servers and UDP sockets listening on an interface regardless of its addresses, the machine's interfaces and their changes, in a native addon | no |
| [`@lakutata/mongo-embedded`](packages/mongo-embedded) | An embedded MongoDB, the database for the `mongo-embedded` type in `lakutata/orm`: MongoDB 8.0 semantics on SQLite, in a native addon | no |
| [`@lakutata/thermal`](packages/thermal) | Receipts, labels and wristbands written in HTML and CSS, rendered to a thermal printer's dots and encoded as ESC/POS, TSPL or ZPL, in a native addon | no |
| [`@lakutata/thermal-printer`](packages/thermal-printer) | Thermal printers: a manager component that finds them and opens them from saved definitions, printing over the network, a print queue, USB, a serial port or Bluetooth | no |
| [`@lakutata/serial`](packages/serial) | Serial ports and classic Bluetooth devices as streams, their lines and their listing, in a native addon | no |
| [`@lakutata/ldap`](packages/ldap) | LDAP: a client component signing users in against a directory, a server component, and a directory backend in the application's database | no |
| [`@lakutata/ldap-engine`](packages/ldap-engine) | LDAP without an application: the protocol, a client, and a server whose backends store the entries | no |
| [`@lakutata/cli`](packages/cli) | The `lakutata` command: projects, workspaces, migrations, packaging | no |
| [`@lakutata/builder`](packages/builder) | Bundles, executables and installers, used by `lakutata package` | no |
| [`@lakutata/crypto-compat`](packages/crypto-compat) | The `node:crypto` algorithms some runtimes lack (Argon2, ChaCha20-Poly1305, AES-CCM, AES-OCB, AES-XTS, AES key wrap, SM4, ARIA, Camellia, SM3, SHA-3, BLAKE2) in JavaScript, with the interface of `node:crypto`; added to the executables by `@lakutata/builder`, with DSA signatures and the key types Bun lacks (SM2, Ed448, X448…); `compatCrypto()` for libraries, and SM2 of GB/T 32918 | no |

The `lakutata create` templates are the `@lakutata/template-*` packages, listed by `@lakutata/templates`.

## Documentation

- [lakutata.com](https://lakutata.com): the guides and the examples, in English and Chinese, and the API reference.
  Their sources are [`packages/lakutata/doc`](packages/lakutata/doc) (`en`, `zh`, and their `examples`) and the
  packages' type declarations.
- Each package has a README with its options, API and errors.
- [`plugins/lakutata`](plugins/lakutata): the framework's Agent Skill, for AI coding assistants. For any assistant, run
  `npx skills add lakutata/lakutata`; for Claude Code, `/plugin install lakutata --marketplace lakutata/lakutata`; for
  the other assistants, and for how the skill works, see [its page](https://lakutata.com/skill/).

## Development

```bash
npm install
npm run build        # compiles every package, in the order of their dependencies
npm run test:unit    # the unit tests of the packages
npm run lint         # ESLint, and the check of the documentation of the public API

cd website && npm ci && npm run dev    # the website, once the packages are built
```

The repository holds the packages and the templates (`packages/`), the website (`website/`) and the build and
documentation-check scripts (`scripts/`). [CONTRIBUTING.md](CONTRIBUTING.md) describes the naming rules and how
the public API is documented.

## Lakutata 2.x

Lakutata 3 brought the framework and its packages into this repository. The `lakutata` 2.x releases are tagged here
(`2.0.x`). The 2.x versions of `@lakutata/cli`, `@lakutata/dbus` and `@lakutata/nats` come from
[lakutata-packages](https://github.com/lakutata/lakutata-packages), and the 2.x templates from the `lakutata-template-*`
repositories. To upgrade a 2.x project to 3.x, see
[Upgrading from Lakutata 2.x](https://lakutata.com/guide/UpgradingFrom2); a project on Lakutata 1.x (`@lakutata/core`
1.x and the `@lakutata-module/*` and `@lakutata-component/*` packages) follows
[Upgrading from Lakutata 1.x](https://lakutata.com/guide/UpgradingFrom1) instead.

## License

[MIT](LICENSE)
