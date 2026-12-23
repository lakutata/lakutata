import {describe, it} from 'node:test'
import {Container} from '../../lib/core/Container.js'
import {BaseObject} from '../../lib/base/BaseObject.js'
import assert from 'node:assert'
import {Autoload} from '../../decorators/di/Autoload.js'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {TestObj} from './resources/glob-modules/TestObj.js'
import {FirstObject, SecondObject} from './resources/glob-multiple/Objects.js'
import {OBJECT_ID} from '../../options/LoadObjectOptions.js'
import {Singleton, Transient} from '../../decorators/di/Lifetime.js'
import {Inject} from '../../decorators/di/Inject.js'

const instanceSet: Set<BaseObject> = new Set()

@Transient(true)
class RegistrationTestClass extends BaseObject {

    protected async init(): Promise<void> {
        instanceSet.add(this)
    }

    protected async destroy(): Promise<void> {
        instanceSet.delete(this)
    }

    public foo(): string {
        return 'bar'
    }
}

describe('DI Test', (): void => {

    const container: Container = new Container()
    let subContainer: Container

    it('add named(symbol) registration', async (): Promise<void> => {
        const symbol: symbol = Symbol('test')
        await container.load([{[OBJECT_ID]: symbol, class: RegistrationTestClass}])
        const registration: RegistrationTestClass = await container.get<RegistrationTestClass>(symbol)
        assert.equal(registration.foo(), 'bar')
    })
    it('add named(string) registration', async (): Promise<void> => {
        await container.load([{[OBJECT_ID]: 'test', class: RegistrationTestClass}])
        const registration: RegistrationTestClass = await container.get<RegistrationTestClass>('test')
        assert.equal(registration.foo(), 'bar')
    })
    it('get autoload registration', async (): Promise<void> => {
        @Autoload()
        class AutoloadRegistrationTestClass extends RegistrationTestClass {
            public foo(): string {
                return 'autoload'
            }
        }

        const registration: AutoloadRegistrationTestClass = await container.get<AutoloadRegistrationTestClass>(AutoloadRegistrationTestClass)
        assert.equal(registration.foo(), 'autoload')
    })
    it('inject an autoload class', async (): Promise<void> => {
        @Autoload()
        @Singleton()
        class AutoloadNotifier extends BaseObject {
            public readonly sent: string[] = []
        }

        class NotifierUser extends BaseObject {
            @Inject(AutoloadNotifier)
            public readonly notifier: AutoloadNotifier
        }

        const first: NotifierUser = await container.build(NotifierUser)
        const second: NotifierUser = await container.build(NotifierUser)
        assert.ok(first.notifier instanceof AutoloadNotifier)
        //Registered once, then shared
        assert.strictEqual(first.notifier, second.notifier)
        assert.strictEqual(first.notifier, await container.get(AutoloadNotifier))
    })
    it('load module by glob', async (): Promise<void> => {
        await container.load([`${path.resolve(path.dirname(fileURLToPath(import.meta.url)), './resources/glob-modules')}/**.js`])
        const registration: TestObj = await container.get(TestObj)
        assert.equal(registration.foo(), 'bar')
    })
    it('registers every object class exported by a file of a glob, fails on a file which cannot be imported', async (): Promise<void> => {
        const resources: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), './resources')
        await container.load([`${resources}/glob-multiple/**.js`])
        assert.equal((await container.get(FirstObject)).name(), 'first')
        assert.equal((await container.get(SecondObject)).name(), 'second')
        await assert.rejects(container.load([`${resources}/glob-broken/**.js`]), /Broken\.js matched by .* cannot be imported: The module is broken/)
    })
    it('loads a glob packed with the application from its modules, refuses the globs not packed with it', async (): Promise<void> => {
        const globals: Record<symbol, unknown> = globalThis as Record<symbol, unknown>
        class PackedObject extends BaseObject {
            public name(): string {
                return 'packed'
            }
        }
        //The table of a packed application (written by the builder): an ES module, a CommonJS module as its default
        globals[Symbol.for('lakutata.globs')] = {'build/objects/*.js': [(): Record<string, unknown> => ({PackedObject}), (): Record<string, unknown> => ({default: class NotAnObject {}})]}
        try {
            await container.load(['./build/objects/*.js'])
            assert.equal((await container.get(PackedObject)).name(), 'packed')
            //The same key: from the working directory of the application
            await container.load(['@runtime/build/objects/*.js', 'build/objects/*.js'])
            //Not packed: scanned when the application is not packed, refused when it is
            await container.load(['./build/none/*.js'])
            globals[Symbol.for('lakutata.packaged')] = {resources: (): string => '/'}
            await assert.rejects(container.load(['./build/none/*.js']), /The glob "\.\/build\/none\/\*\.js" was not packed with the application/)
        } finally {
            delete globals[Symbol.for('lakutata.globs')]
            delete globals[Symbol.for('lakutata.packaged')]
        }
    })
    it('builds an instance of a base object class by injecting dependencies, but without registering it in the container', async (): Promise<void> => {
        class TmpObject extends BaseObject {
            public foo(): string {
                return 'tmp'
            }
        }

        const registration: TmpObject = await container.build(TmpObject)
        assert.equal(registration.foo(), 'tmp')
    })
    it('get root container registration in sub container', async (): Promise<void> => {
        subContainer = container.createScope()
        assert.notEqual(subContainer, container)
        const registration: RegistrationTestClass = await subContainer.get<RegistrationTestClass>('test')
        assert.equal(registration.foo(), 'bar')
    })
    it('add registration to sub container', async (): Promise<void> => {
        await subContainer.load([{
            [OBJECT_ID]: 'subTest',
            class: class extends RegistrationTestClass {
                public foo(): string {
                    return 'sub-bar'
                }
            }
        }])
        const registration: RegistrationTestClass = await subContainer.get<RegistrationTestClass>('subTest')
        assert.equal(registration.foo(), 'sub-bar')
    })
    it('root container should not allowed access registrations inside sub container', async (): Promise<void> => {
        assert.equal(container.has('subTest'), false)
    })

    it('all registration instance should be destroyed after root container destroyed', async (): Promise<void> => {
        await container.destroy()
        assert.equal(instanceSet.size, 0)
    })

})
