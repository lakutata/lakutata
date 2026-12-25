import {parseModule} from './Files.js'

/**
 * Every node of a syntax tree with its parent
 * @param tree
 */
function parentsOf(tree: any): Map<any, any> {
    const parents: Map<any, any> = new Map()
    const visit = (node: any, parent: any): void => {
        if (!node || typeof node.type !== 'string') return
        parents.set(node, parent)
        for (const key of Object.keys(node)) {
            if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue
            const value: any = node[key]
            if (Array.isArray(value)) value.forEach((child: any): void => visit(child, node))
            else if (value && typeof value.type === 'string') visit(value, node)
        }
    }
    visit(tree, null)
    return parents
}

/**
 * The name of a property key, when it is not computed
 * @param key
 * @param computed
 */
function keyName(key: any, computed: boolean): string | undefined {
    if (computed) return undefined
    if (key.type === 'Identifier') return key.name
    return key.type === 'Literal' ? String(key.value) : undefined
}

/**
 * The name a function or a class without a name of its own gets from where it is written: the variable, the property
 * or the parameter it is the value of
 * @param parents
 * @param node
 */
function contextName(parents: Map<any, any>, node: any): string | undefined {
    const parent: any = parents.get(node)
    if (!parent) return undefined
    if (parent.type === 'VariableDeclarator' && parent.init === node && parent.id.type === 'Identifier') return parent.id.name
    if (parent.type === 'AssignmentExpression' && parent.right === node && parent.operator === '=' && parent.left.type === 'Identifier') return parent.left.name
    if ((parent.type === 'Property' || parent.type === 'PropertyDefinition') && parent.value === node) return keyName(parent.key, parent.computed)
    if (parent.type === 'AssignmentPattern' && parent.right === node && parent.left.type === 'Identifier') return parent.left.name
    return undefined
}

/**
 * The names an esbuild bundle sets by keepNames (__name(target, "name")) that its classes and functions have without
 * them, removed: only the ones esbuild renamed (two classes of one name in one scope) keep theirs. Setting a name
 * defines a property of the class or the function, after which Bun's ahead-of-time compiler no longer relies on its
 * shape, which slows the compiled code. Read by the syntax tree; a call it cannot prove redundant is kept
 * @param source the bundle
 * @param file the bundle's file, for the errors
 * @returns the bundle without the redundant names
 */
export function keepNeededNames(source: string, file: string): string {
    if (!source.includes('__name(')) return source
    const tree: any = parseModule(source, file)
    const parents: Map<any, any> = parentsOf(tree)
    //The name a class or a function has: its own, else the one of where it is written
    const nameOf = (node: any, context: any): string | undefined => node.id?.name ?? contextName(parents, context)
    const edits: [number, number][] = []
    for (const node of parents.keys()) {
        if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== '__name' || node.arguments.length !== 2) continue
        const [target, literal] = node.arguments
        if (literal.type !== 'Literal' || typeof literal.value !== 'string') continue
        const statement: any = parents.get(node)
        //static { __name(this, "N") }
        if (target.type === 'ThisExpression') {
            const block: any = statement?.type === 'ExpressionStatement' ? parents.get(statement) : undefined
            const klass: any = block?.type === 'StaticBlock' ? parents.get(parents.get(block)) : undefined
            if (klass && (klass.type === 'ClassDeclaration' || klass.type === 'ClassExpression') && nameOf(klass, klass) === literal.value) {
                edits.push(block.body.length === 1 ? [block.start, block.end] : [statement.start, statement.end])
            }
            continue
        }
        //__name(foo, "foo"); after the declaration of the function foo
        if (target.type === 'Identifier' && statement?.type === 'ExpressionStatement' && target.name === literal.value) {
            edits.push([statement.start, statement.end])
            continue
        }
        //__name(<function or class>, "N") as a value: the call unwrapped
        if (['FunctionExpression', 'ArrowFunctionExpression', 'ClassExpression'].includes(target.type) && nameOf(target, node) === literal.value) {
            edits.push([node.start, target.start], [target.end, node.end])
        }
    }
    edits.sort((a: [number, number], b: [number, number]): number => b[0] - a[0])
    let code: string = source
    for (const [start, end] of edits) code = code.slice(0, start) + code.slice(end)
    return code
}
