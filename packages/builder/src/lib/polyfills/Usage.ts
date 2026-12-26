import {parseModule} from '../Files.js'

/**
 * What a code uses of the built-in objects, read from its syntax tree: the globals it references without declaring them
 * ("Temporal", "Iterator"), the static members of those globals ("Promise.withResolvers", "Symbol.dispose"), and the
 * names of the properties it reads of any object ("toSorted", "union", "[Symbol.dispose]"), whose receivers the tree
 * does not tell
 */
export class BuiltinUsage {
    public readonly globals: Set<string> = new Set()
    public readonly statics: Set<string> = new Set()
    public readonly properties: Set<string> = new Set()
    /**
     * Whether a code could not be read: it may use every built-in object
     */
    public everything: boolean = false

    /**
     * Add the uses of a code
     * @param source The code (a script or an ES module).
     * @param file Its file, for the errors.
     * @throws {Error} When the code cannot be parsed or walked; it is then taken as using every built-in object.
     */
    public add(source: string, file: string): void {
        try {
            new ScopeWalker(this).program(parseModule(source, file))
        } catch (error) {
            this.everything = true
            throw error
        }
    }
}

/**
 * The names declared in a scope; the scope of a function also holds its var declarations
 */
type Scope = { names: Set<string>, parent?: Scope }

/**
 * The names a binding pattern declares
 * @param pattern
 * @param names
 */
function boundNames(pattern: any, names: Set<string>): void {
    if (!pattern) return
    switch (pattern.type) {
        case 'Identifier':
            names.add(pattern.name)
            break
        case 'ObjectPattern':
            for (const property of pattern.properties) boundNames(property.type === 'RestElement' ? property.argument : property.value, names)
            break
        case 'ArrayPattern':
            for (const element of pattern.elements) boundNames(element, names)
            break
        case 'RestElement':
            boundNames(pattern.argument, names)
            break
        case 'AssignmentPattern':
            boundNames(pattern.left, names)
            break
    }
}

/**
 * The var declarations and the function declarations of a function body, in its blocks too, not in its nested functions
 * @param node
 * @param names
 */
function hoisted(node: any, names: Set<string>): void {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'VariableDeclaration') {
        if (node.kind === 'var') for (const declarator of node.declarations) boundNames(declarator.id, names)
        //Their initializers may hold functions, not declarations of this scope
        return
    }
    if (node.type === 'FunctionDeclaration') {
        if (node.id) names.add(node.id.name)
        return
    }
    if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression' || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return
    for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'loc') continue
        const value: any = node[key]
        if (Array.isArray(value)) value.forEach((child: any): void => hoisted(child, names))
        else if (value && typeof value.type === 'string') hoisted(value, names)
    }
}

/**
 * The lexical declarations of a list of statements: let, const, class, and the functions (block-scoped in a block)
 * @param statements
 * @param names
 */
function lexical(statements: any[], names: Set<string>): void {
    for (const statement of statements) {
        const declaration: any = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' ? statement.declaration : statement
        if (!declaration) continue
        if (declaration.type === 'VariableDeclaration' && declaration.kind !== 'var') for (const declarator of declaration.declarations) boundNames(declarator.id, names)
        else if ((declaration.type === 'ClassDeclaration' || declaration.type === 'FunctionDeclaration') && declaration.id) names.add(declaration.id.name)
        else if (declaration.type === 'ImportDeclaration') for (const specifier of declaration.specifiers) names.add(specifier.local.name)
    }
}

/**
 * The walk of a syntax tree resolving each identifier in the scopes it is in
 */
class ScopeWalker {
    constructor(private readonly usage: BuiltinUsage) {
    }

    public program(program: any): void {
        const scope: Scope = {names: new Set()}
        hoisted(program, scope.names)
        lexical(program.body, scope.names)
        for (const statement of program.body) this.visit(statement, scope)
    }

    /**
     * Whether a name is declared in the scope or in one it is in
     * @param name
     * @param scope
     */
    private declared(name: string, scope: Scope | undefined): boolean {
        for (let at: Scope | undefined = scope; at; at = at.parent) if (at.names.has(name)) return true
        return false
    }

    /**
     * A global the code reads: an identifier no scope declares, or a member of globalThis
     * @param node
     * @param scope
     */
    private globalName(node: any, scope: Scope): string | undefined {
        if (node.type === 'Identifier') return this.declared(node.name, scope) ? undefined : node.name
        if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier' && node.object.type === 'Identifier' &&
            node.object.name === 'globalThis' && !this.declared('globalThis', scope)) return node.property.name
        return undefined
    }

    /**
     * The name of the property a member expression or a property key reads: an identifier, a string, or a well-known
     * symbol (Symbol.dispose, as "[Symbol.dispose]")
     * @param key
     * @param computed
     * @param scope
     */
    private propertyName(key: any, computed: boolean, scope: Scope): string | undefined {
        if (!computed) return key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : undefined
        if (key.type === 'Literal' && typeof key.value === 'string') return key.value
        if (key.type === 'MemberExpression' && !key.computed && key.property.type === 'Identifier' && this.globalName(key.object, scope) === 'Symbol') return `[Symbol.${key.property.name}]`
        return undefined
    }

    /**
     * A member read: its property name, and the static member when its object is a global
     * @param object
     * @param name
     * @param scope
     */
    private member(object: any, name: string | undefined, scope: Scope): void {
        if (name === undefined) return
        this.usage.properties.add(name)
        const owner: string | undefined = this.globalName(object, scope)
        if (owner !== undefined) this.usage.statics.add(`${owner}.${name}`)
    }

    /**
     * The properties a destructuring pattern reads of its value: const {withResolvers} = Promise
     * @param pattern
     * @param value
     * @param scope
     */
    private destructured(pattern: any, value: any, scope: Scope): void {
        //for (const {a} of list): no value of its own
        if (pattern?.type !== 'ObjectPattern' || !value) return
        for (const property of pattern.properties) {
            if (property.type !== 'Property') continue
            this.member(value, this.propertyName(property.key, property.computed, scope), scope)
        }
    }

    /**
     * A function: its parameters, its own name (of an expression) and its body in a scope of their own
     * @param node
     * @param scope
     */
    private func(node: any, scope: Scope): void {
        const outer: Scope = node.type === 'FunctionExpression' && node.id ? {names: new Set([node.id.name]), parent: scope} : scope
        const inner: Scope = {names: new Set(node.type === 'ArrowFunctionExpression' ? [] : ['arguments']), parent: outer}
        for (const parameter of node.params) boundNames(parameter, inner.names)
        if (node.body.type === 'BlockStatement') {
            hoisted(node.body, inner.names)
            lexical(node.body.body, inner.names)
        }
        for (const parameter of node.params) this.pattern(parameter, inner)
        if (node.body.type === 'BlockStatement') for (const statement of node.body.body) this.visit(statement, inner)
        else this.visit(node.body, inner)
    }

    /**
     * A binding pattern: the default values and the computed keys it holds are code
     * @param pattern
     * @param scope
     */
    private pattern(pattern: any, scope: Scope): void {
        if (!pattern) return
        switch (pattern.type) {
            case 'ObjectPattern':
                for (const property of pattern.properties) {
                    if (property.type === 'RestElement') this.pattern(property.argument, scope)
                    else {
                        if (property.computed) this.visit(property.key, scope)
                        this.pattern(property.value, scope)
                    }
                }
                break
            case 'ArrayPattern':
                for (const element of pattern.elements) this.pattern(element, scope)
                break
            case 'RestElement':
                this.pattern(pattern.argument, scope)
                break
            case 'AssignmentPattern':
                this.pattern(pattern.left, scope)
                this.visit(pattern.right, scope)
                break
            case 'MemberExpression':
                //The target of an assignment pattern
                this.visit(pattern, scope)
                break
        }
    }

    /**
     * A block of statements in a scope of its own
     * @param statements
     * @param scope
     */
    private block(statements: any[], scope: Scope): void {
        const inner: Scope = {names: new Set(), parent: scope}
        lexical(statements, inner.names)
        for (const statement of statements) this.visit(statement, inner)
    }

    private visit(node: any, scope: Scope): void {
        if (!node || typeof node.type !== 'string') return
        switch (node.type) {
            case 'Identifier': {
                const name: string | undefined = this.globalName(node, scope)
                if (name !== undefined) this.usage.globals.add(name)
                return
            }
            case 'MemberExpression': {
                const name: string | undefined = this.globalName(node, scope)
                //globalThis.Temporal
                if (name !== undefined) this.usage.globals.add(name)
                this.member(node.object, this.propertyName(node.property, node.computed, scope), scope)
                this.visit(node.object, scope)
                if (node.computed) this.visit(node.property, scope)
                return
            }
            case 'FunctionDeclaration':
            case 'FunctionExpression':
            case 'ArrowFunctionExpression':
                this.func(node, scope)
                return
            case 'ClassDeclaration':
            case 'ClassExpression': {
                const inner: Scope = node.id ? {names: new Set([node.id.name]), parent: scope} : scope
                this.visit(node.superClass, inner)
                for (const element of node.body.body) {
                    //The names a class defines are not reads
                    if (element.computed) this.visit(element.key, inner)
                    if (element.type === 'StaticBlock') this.block(element.body, inner)
                    else this.visit(element.value, inner)
                }
                return
            }
            case 'VariableDeclaration':
                for (const declarator of node.declarations) {
                    this.pattern(declarator.id, scope)
                    this.destructured(declarator.id, declarator.init, scope)
                    this.visit(declarator.init, scope)
                }
                return
            case 'AssignmentExpression':
                if (node.left.type === 'ObjectPattern' || node.left.type === 'ArrayPattern') {
                    this.pattern(node.left, scope)
                    this.destructured(node.left, node.right, scope)
                } else this.visit(node.left, scope)
                this.visit(node.right, scope)
                return
            case 'BlockStatement':
                this.block(node.body, scope)
                return
            case 'StaticBlock':
                this.block(node.body, scope)
                return
            case 'SwitchStatement': {
                this.visit(node.discriminant, scope)
                const inner: Scope = {names: new Set(), parent: scope}
                for (const branch of node.cases) lexical(branch.consequent, inner.names)
                for (const branch of node.cases) {
                    this.visit(branch.test, inner)
                    for (const statement of branch.consequent) this.visit(statement, inner)
                }
                return
            }
            case 'ForStatement':
            case 'ForInStatement':
            case 'ForOfStatement': {
                const inner: Scope = {names: new Set(), parent: scope}
                const head: any = node.type === 'ForStatement' ? node.init : node.left
                if (head?.type === 'VariableDeclaration' && head.kind !== 'var') for (const declarator of head.declarations) boundNames(declarator.id, inner.names)
                for (const key of ['init', 'left', 'right', 'test', 'update', 'body']) {
                    const child: any = node[key]
                    if (key === 'left' && child && child.type !== 'VariableDeclaration') this.pattern(child, inner)
                    else this.visit(child, inner)
                }
                return
            }
            case 'CatchClause': {
                const inner: Scope = {names: new Set(), parent: scope}
                boundNames(node.param, inner.names)
                this.pattern(node.param, inner)
                this.block(node.body.body, inner)
                return
            }
            case 'Property':
                if (node.computed) this.visit(node.key, scope)
                //A shorthand property reads the variable of its name
                if (node.shorthand && node.value.type === 'Identifier') this.visit(node.value, scope)
                else if (node.value) this.visit(node.value, scope)
                return
            case 'LabeledStatement':
                this.visit(node.body, scope)
                return
            case 'BreakStatement':
            case 'ContinueStatement':
            case 'MetaProperty':
            case 'ImportDeclaration':
                return
            case 'ExportNamedDeclaration':
                //export {a as b} reads a; export ... from reads nothing of this module
                if (node.declaration) this.visit(node.declaration, scope)
                else if (!node.source) for (const specifier of node.specifiers) this.visit(specifier.local, scope)
                return
            case 'ExportAllDeclaration':
                return
        }
        for (const key of Object.keys(node)) {
            if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue
            const value: any = node[key]
            if (Array.isArray(value)) value.forEach((child: any): void => this.visit(child, scope))
            else if (value && typeof value.type === 'string') this.visit(value, scope)
        }
    }
}
