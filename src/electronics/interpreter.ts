/*
  A small, sandboxed JavaScript interpreter for board programs.

  Why not just run the code with the browser's JavaScript engine?
    1. Safety: a design file shared by someone else could contain code that
       reads your files or sends data away. This interpreter only knows the
       functions SOCK gives it (pinMode, Serial, Servo...). It can't reach
       the page, the network, or your files.
    2. Timing: a real Arduino takes time to run code, and delay() pauses
       it. The interpreter can pause ANYWHERE (inside a while loop, inside
       delay) and resume when the physics has caught up, so the board and
       the physics run in lockstep on one simulated clock.

  How the clock works: every piece of code the program runs costs a little
  board time (NODE_COST µs per expression or statement, about what a 16 MHz
  ATmega328P needs). delay(ms) adds ms of board time in one go. When the
  board's clock passes the physics time, the interpreter pauses until the
  physics catches up. So a busy "while (digitalRead(2) == HIGH) {}" loop
  really does let time pass, just as it would on the real chip.

  Supported: var/let/const, functions and arrow functions, if/else, for,
  for...of, while, do...while, switch, break/continue, return, try/catch,
  throw, arrays, objects, strings, template literals, and the usual
  operators. Not supported (clear error if used): classes, destructuring,
  regular expressions, async code, getters/setters.

  The code is parsed by acorn (a standard JavaScript parser) and then
  walked node by node here. Each step is a generator, which is what lets
  execution pause and resume anywhere.
*/
import { parse } from 'acorn'

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any
export type Value = unknown

/** µs of board time per expression or statement evaluated (rough: ~16 ATmega328P clock cycles). */
export const NODE_COST = 1
const CALL_COST = 2
const MAX_CALL_DEPTH = 120
const MAX_ARRAY = 100_000

export class ProgramError extends Error {
  line: number | null
  constructor(message: string, line: number | null) {
    super(message)
    this.line = line
  }
}

/** A function written in the board program. */
export class Closure {
  node: N
  scope: Scope
  name: string
  constructor(node: N, scope: Scope, name: string) {
    this.node = node
    this.scope = scope
    this.name = name
  }
}

type HostImpl = (args: Value[], self: Value, interp: Interpreter) => Value
type HostGenImpl = (args: Value[], self: Value, interp: Interpreter) => Generator<symbol, Value, unknown>

/** A function SOCK provides to the program (digitalWrite, Serial.println...). */
export class HostFunction {
  name: string
  impl: HostImpl | HostGenImpl
  /** true: impl is a generator and may pause the program (delay, pulseIn, callbacks). */
  blocking: boolean
  /** true: can be used with `new` (Servo, MPU6050). */
  constructible: boolean
  constructor(name: string, impl: HostImpl | HostGenImpl, opts: { blocking?: boolean; constructible?: boolean } = {}) {
    this.name = name
    this.impl = impl
    this.blocking = !!opts.blocking
    this.constructible = !!opts.constructible
  }
}

/** An object SOCK provides (Serial, Math, a Servo...). Only its listed members are visible. */
export class HostObject {
  name: string
  members: Record<string, Value>
  constructor(name: string, members: Record<string, Value>) {
    this.name = name
    this.members = members
  }
}

export const host = (name: string, impl: HostImpl) => new HostFunction(name, impl)
export const hostBlocking = (name: string, impl: HostGenImpl) => new HostFunction(name, impl, { blocking: true })

interface Binding {
  value: Value
  constant: boolean
}

class Scope {
  vars = new Map<string, Binding>()
  parent: Scope | null
  isFunction: boolean
  constructor(parent: Scope | null, isFunction = false) {
    this.parent = parent
    this.isFunction = isFunction
  }
  lookup(name: string): Binding | undefined {
    for (let s: Scope | null = this; s; s = s.parent) {
      const b = s.vars.get(name)
      if (b) return b
    }
    return undefined
  }
  functionScope(): Scope {
    let s: Scope = this
    while (!s.isFunction && s.parent) s = s.parent
    return s
  }
}

class BreakSignal {
  label: string | null
  constructor(label: string | null) {
    this.label = label
  }
}
class ContinueSignal {
  label: string | null
  constructor(label: string | null) {
    this.label = label
  }
}
class ReturnSignal {
  value: Value
  constructor(value: Value) {
    this.value = value
  }
}
class ThrowSignal {
  value: Value
  constructor(value: Value) {
    this.value = value
  }
}

const PAUSE = Symbol('pause')
export type PauseToken = typeof PAUSE

const isPlainObject = (v: Value): v is Record<string, Value> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === null

/** Turn any program value into text, without ever running native conversion hooks. */
export function toText(v: Value, depth = 0): string {
  if (v === undefined) return 'undefined'
  if (v === null) return 'null'
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return depth > 3 ? '…' : v.map((e) => (e == null ? '' : toText(e, depth + 1))).join(',')
  if (v instanceof Closure || v instanceof HostFunction) return `function ${v.name}`
  if (v instanceof HostObject) return `[object ${v.name}]`
  return '[object Object]'
}

/** A primitive version of a value, safe to hand to native operators. */
const prim = (v: Value): Value => (typeof v === 'object' && v !== null ? toText(v) : v)

function typeOf(v: Value): string {
  if (v instanceof Closure || v instanceof HostFunction) return 'function'
  if (typeof v === 'object' && v !== null) return 'object'
  return typeof v
}

const STRING_METHODS = new Set([
  'charAt', 'charCodeAt', 'indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith', 'slice', 'substring', 'substr',
  'toUpperCase', 'toLowerCase', 'trim', 'trimStart', 'trimEnd', 'split', 'replace', 'replaceAll', 'repeat', 'padStart', 'padEnd', 'concat', 'at',
])
const ARRAY_SIMPLE = new Set(['push', 'pop', 'shift', 'unshift', 'indexOf', 'lastIndexOf', 'includes', 'join', 'slice', 'splice', 'concat', 'reverse', 'fill', 'at'])
const ARRAY_CALLBACK = new Set(['forEach', 'map', 'filter', 'find', 'findIndex', 'some', 'every', 'reduce', 'sort'])

export class Interpreter {
  /** Board time in µs. */
  clock = 0
  /** Run until the clock reaches this (µs). */
  private deadline = 0
  state: 'ready' | 'running' | 'done' | 'error' = 'ready'
  error: ProgramError | null = null
  /** Line being run (for error messages). */
  line: number | null = null
  readonly globals = new Scope(null, true)
  private ast: N
  private gen: Generator<symbol, void, unknown> | null = null
  private depth = 0

  /** Throws ProgramError if the code has a syntax error. */
  constructor(source: string, globals: Record<string, Value>) {
    try {
      this.ast = parse(source, { ecmaVersion: 2022, sourceType: 'script', locations: true })
    } catch (e) {
      const err = e as SyntaxError & { loc?: { line: number } }
      throw new ProgramError(`Syntax error: ${err.message.replace(/\s*\(\d+:\d+\)$/, '')}`, err.loc?.line ?? null)
    }
    for (const [k, v] of Object.entries(globals)) this.globals.vars.set(k, { value: v, constant: true })
    this.globals.vars.set('undefined', { value: undefined, constant: true })
    this.globals.vars.set('NaN', { value: NaN, constant: true })
    this.globals.vars.set('Infinity', { value: Infinity, constant: true })
  }

  /** Begin running `entry` (normally: the top level, then setup(), then loop() forever). */
  start(entry: (interp: Interpreter) => Generator<symbol, void, unknown>) {
    this.gen = entry(this)
    this.state = 'running'
  }

  /** The Arduino way: run the file's top level, then setup() once, then loop() forever. */
  *arduinoMain(): Generator<symbol, void, unknown> {
    yield* this.runTopLevel()
    const setup = this.globals.vars.get('setup')?.value
    const loop = this.globals.vars.get('loop')?.value
    if (!(setup instanceof Closure)) throw new ProgramError('Your program needs a setup() function.', null)
    if (!(loop instanceof Closure)) throw new ProgramError('Your program needs a loop() function.', null)
    yield* this.callFunction(setup, [], undefined)
    for (;;) {
      yield* this.callFunction(loop, [], undefined)
      this.clock += CALL_COST
    }
  }

  *runTopLevel(): Generator<symbol, void, unknown> {
    this.hoist(this.ast.body, this.globals)
    for (const stmt of this.ast.body) yield* this.exec(stmt, this.globals)
  }

  /** Advance the program until its clock reaches `us` (or it ends or fails). */
  runUntil(us: number) {
    if (this.state !== 'running' || !this.gen) return
    this.deadline = us
    try {
      while (this.clock < us) {
        const r = this.gen.next()
        if (r.done) {
          this.state = 'done'
          return
        }
      }
    } catch (e) {
      this.state = 'error'
      this.error = this.wrapError(e)
    }
  }

  private wrapError(e: unknown): ProgramError {
    if (e instanceof ProgramError) return e
    if (e instanceof ThrowSignal) return new ProgramError(`Uncaught error: ${this.errorText(e.value)}`, this.line)
    if (e instanceof BreakSignal || e instanceof ContinueSignal) return new ProgramError('break/continue used outside a loop.', this.line)
    if (e instanceof ReturnSignal) return new ProgramError('return used outside a function.', this.line)
    if (e instanceof RangeError) return new ProgramError(`Out of memory or too deep: ${e.message}`, this.line)
    return new ProgramError(e instanceof Error ? e.message : String(e), this.line)
  }

  private errorText(v: Value): string {
    if (isPlainObject(v) && typeof v.message === 'string') return v.message
    return toText(v)
  }

  /** Stop with an error at the current line. */
  fail(message: string): never {
    throw new ProgramError(message, this.line)
  }

  /** Pause point for host functions that use time (delay, pulseIn). */
  *wait(): Generator<symbol, void, unknown> {
    if (this.clock >= this.deadline) yield PAUSE
  }

  /* ---------------- declarations ---------------- */

  private declare(scope: Scope, name: string, value: Value, constant: boolean) {
    scope.vars.set(name, { value, constant })
  }

  /** Function declarations and `var`s are visible in their whole function, before their line (JavaScript "hoisting"). */
  private hoist(body: N[], scope: Scope) {
    const fnScope = scope.functionScope()
    const visit = (node: N) => {
      if (!node || typeof node !== 'object') return
      switch (node.type) {
        case 'VariableDeclaration':
          if (node.kind === 'var') for (const d of node.declarations) if (d.id.type === 'Identifier' && !fnScope.vars.has(d.id.name)) this.declare(fnScope, d.id.name, undefined, false)
          break
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
        case 'ClassDeclaration':
          return
      }
      for (const key of ['body', 'consequent', 'alternate', 'init', 'block', 'handler', 'finalizer', 'cases', 'left']) {
        const child = node[key]
        if (Array.isArray(child)) child.forEach(visit)
        else if (child && typeof child === 'object' && child.type) visit(child)
      }
    }
    for (const stmt of body) {
      if (stmt.type === 'FunctionDeclaration') this.declare(scope, stmt.id.name, new Closure(stmt, scope, stmt.id.name), false)
      else visit(stmt)
    }
  }

  /* ---------------- statements ---------------- */

  private *exec(node: N, scope: Scope): Generator<symbol, void, unknown> {
    this.line = node.loc?.start.line ?? this.line
    this.clock += NODE_COST
    if (this.clock >= this.deadline) yield PAUSE

    switch (node.type) {
      case 'ExpressionStatement':
        yield* this.evaluate(node.expression, scope)
        return
      case 'VariableDeclaration':
        for (const d of node.declarations) {
          if (d.id.type !== 'Identifier') this.fail('Destructuring (const {a, b} = …) is not supported yet.')
          const value = d.init ? yield* this.evaluate(d.init, scope) : undefined
          if (d.init && (value instanceof Closure) && value.name === '') value.name = d.id.name
          if (node.kind === 'var') {
            if (d.init || !scope.functionScope().vars.has(d.id.name)) this.assignName(d.id.name, value, scope)
          } else {
            this.declare(scope, d.id.name, value, node.kind === 'const')
          }
        }
        return
      case 'FunctionDeclaration':
      case 'EmptyStatement':
        return
      case 'BlockStatement': {
        const inner = new Scope(scope)
        this.hoistFunctions(node.body, inner)
        for (const s of node.body) yield* this.exec(s, inner)
        return
      }
      case 'IfStatement':
        if (yield* this.evaluate(node.test, scope)) yield* this.exec(node.consequent, scope)
        else if (node.alternate) yield* this.exec(node.alternate, scope)
        return
      case 'ForStatement': {
        const loopScope = new Scope(scope)
        if (node.init) {
          if (node.init.type === 'VariableDeclaration') yield* this.exec(node.init, loopScope)
          else yield* this.evaluate(node.init, loopScope)
        }
        for (;;) {
          if (node.test && !(yield* this.evaluate(node.test, loopScope))) break
          if (yield* this.loopBody(node, loopScope)) break
          if (node.update) yield* this.evaluate(node.update, loopScope)
        }
        return
      }
      case 'ForOfStatement':
      case 'ForInStatement': {
        const collection = yield* this.evaluate(node.right, scope)
        let items: Value[]
        if (node.type === 'ForOfStatement') {
          if (Array.isArray(collection)) items = [...collection]
          else if (typeof collection === 'string') items = [...collection]
          else this.fail('for…of needs an array or a string.')
        } else {
          if (Array.isArray(collection)) items = collection.map((_, i) => String(i))
          else if (isPlainObject(collection)) items = Object.keys(collection)
          else this.fail('for…in needs an object or array.')
        }
        for (const item of items) {
          const loopScope = new Scope(scope)
          const left = node.left
          if (left.type === 'VariableDeclaration') {
            const id = left.declarations[0].id
            if (id.type !== 'Identifier') this.fail('Destructuring is not supported yet.')
            if (left.kind === 'var') this.assignName(id.name, item, scope)
            else this.declare(loopScope, id.name, item, left.kind === 'const')
          } else {
            yield* this.assignTo(left, item, scope)
          }
          if (yield* this.loopBody(node, loopScope)) break
        }
        return
      }
      case 'WhileStatement':
        while (yield* this.evaluate(node.test, scope)) {
          if (yield* this.loopBody(node, scope)) break
        }
        return
      case 'DoWhileStatement':
        do {
          if (yield* this.loopBody(node, scope)) break
        } while (yield* this.evaluate(node.test, scope))
        return
      case 'BreakStatement':
        throw new BreakSignal(node.label?.name ?? null)
      case 'ContinueStatement':
        throw new ContinueSignal(node.label?.name ?? null)
      case 'ReturnStatement':
        throw new ReturnSignal(node.argument ? yield* this.evaluate(node.argument, scope) : undefined)
      case 'ThrowStatement':
        throw new ThrowSignal(yield* this.evaluate(node.argument, scope))
      case 'LabeledStatement':
        try {
          node.body.label = node.label.name
          yield* this.exec(node.body, scope)
        } catch (e) {
          if (e instanceof BreakSignal && e.label === node.label.name) return
          throw e
        }
        return
      case 'SwitchStatement': {
        const value = yield* this.evaluate(node.discriminant, scope)
        const inner = new Scope(scope)
        let matched = false
        try {
          for (const c of node.cases) {
            if (!matched && c.test) matched = (yield* this.evaluate(c.test, inner)) === value
            if (matched) for (const s of c.consequent) yield* this.exec(s, inner)
          }
          if (!matched) {
            let inDefault = false
            for (const c of node.cases) {
              if (!c.test) inDefault = true
              if (inDefault) for (const s of c.consequent) yield* this.exec(s, inner)
            }
          }
        } catch (e) {
          if (e instanceof BreakSignal && e.label === null) return
          throw e
        }
        return
      }
      case 'TryStatement': {
        try {
          yield* this.exec(node.block, scope)
        } catch (e) {
          if (!node.handler || e instanceof BreakSignal || e instanceof ContinueSignal || e instanceof ReturnSignal) throw e
          const caught = e instanceof ThrowSignal ? e.value : this.errorObject(e)
          const inner = new Scope(scope)
          if (node.handler.param) {
            if (node.handler.param.type !== 'Identifier') this.fail('Destructuring is not supported yet.')
            this.declare(inner, node.handler.param.name, caught, false)
          }
          yield* this.exec(node.handler.body, inner)
        } finally {
          if (node.finalizer) yield* this.exec(node.finalizer, scope)
        }
        return
      }
      case 'ClassDeclaration':
        this.fail('Classes are not supported yet. Use functions and objects.')
        return
      default:
        this.fail(`"${node.type}" is not supported.`)
    }
  }

  private errorObject(e: unknown): Value {
    const err = Object.create(null) as Record<string, Value>
    err.message = e instanceof Error ? e.message : String(e)
    return err
  }

  private hoistFunctions(body: N[], scope: Scope) {
    for (const s of body) if (s.type === 'FunctionDeclaration') this.declare(scope, s.id.name, new Closure(s, scope, s.id.name), false)
  }

  /** Run a loop body once. Returns true if the loop should stop (break). */
  private *loopBody(node: N, scope: Scope): Generator<symbol, boolean, unknown> {
    try {
      yield* this.exec(node.body, scope)
    } catch (e) {
      if (e instanceof BreakSignal && (e.label === null || e.label === node.label)) return true
      if (e instanceof ContinueSignal && (e.label === null || e.label === node.label)) return false
      throw e
    }
    return false
  }

  /* ---------------- expressions ---------------- */

  private *evaluate(node: N, scope: Scope): Generator<symbol, Value, unknown> {
    this.clock += NODE_COST
    if (this.clock >= this.deadline) yield PAUSE

    switch (node.type) {
      case 'Literal':
        if (node.regex) this.fail('Regular expressions are not supported.')
        if (typeof node.value === 'bigint') this.fail('BigInt is not supported.')
        return node.value
      case 'Identifier': {
        const b = scope.lookup(node.name)
        if (!b) this.fail(`${node.name} is not defined.`)
        return b.value
      }
      case 'TemplateLiteral': {
        let out = node.quasis[0].value.cooked
        for (let i = 0; i < node.expressions.length; i++) {
          out += toText(yield* this.evaluate(node.expressions[i], scope)) + node.quasis[i + 1].value.cooked
        }
        return out
      }
      case 'ArrayExpression': {
        const arr: Value[] = []
        for (const el of node.elements) {
          if (el === null) arr.push(undefined)
          else if (el.type === 'SpreadElement') arr.push(...this.spreadable(yield* this.evaluate(el.argument, scope)))
          else arr.push(yield* this.evaluate(el, scope))
        }
        return arr
      }
      case 'ObjectExpression': {
        const obj = Object.create(null) as Record<string, Value>
        for (const p of node.properties) {
          if (p.type === 'SpreadElement') {
            const src = yield* this.evaluate(p.argument, scope)
            if (isPlainObject(src)) Object.assign(obj, src)
            continue
          }
          if (p.kind !== 'init') this.fail('Getters and setters are not supported.')
          const key = p.computed ? toText(prim(yield* this.evaluate(p.key, scope))) : p.key.type === 'Identifier' ? p.key.name : String(p.key.value)
          if (key === '__proto__') this.fail('"__proto__" is not allowed as a key.')
          const value = yield* this.evaluate(p.value, scope)
          if (value instanceof Closure && value.name === '') value.name = key
          obj[key] = value
        }
        return obj
      }
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.async || node.generator) this.fail('async functions and generators are not supported.')
        return new Closure(node, scope, node.id?.name ?? '')
      case 'UnaryExpression': {
        if (node.operator === 'typeof' && node.argument.type === 'Identifier' && !scope.lookup(node.argument.name)) return 'undefined'
        if (node.operator === 'delete') {
          if (node.argument.type !== 'MemberExpression') return true
          const obj = yield* this.evaluate(node.argument.object, scope)
          const key = yield* this.memberKey(node.argument, scope)
          if (isPlainObject(obj)) delete obj[String(key)]
          return true
        }
        const v = yield* this.evaluate(node.argument, scope)
        switch (node.operator) {
          case '-': return -(prim(v) as number)
          case '+': return +(prim(v) as number)
          case '!': return !v
          case '~': return ~(prim(v) as number)
          case 'typeof': return typeOf(v)
          case 'void': return undefined
        }
        return this.fail(`Operator ${node.operator} is not supported.`)
      }
      case 'UpdateExpression': {
        const old = Number(prim(yield* this.evaluate(node.argument, scope)))
        const next = node.operator === '++' ? old + 1 : old - 1
        yield* this.assignTo(node.argument, next, scope)
        return node.prefix ? next : old
      }
      case 'BinaryExpression': {
        const a = yield* this.evaluate(node.left, scope)
        const b = yield* this.evaluate(node.right, scope)
        return this.binary(node.operator, a, b)
      }
      case 'LogicalExpression': {
        const a = yield* this.evaluate(node.left, scope)
        if (node.operator === '&&') return a ? yield* this.evaluate(node.right, scope) : a
        if (node.operator === '||') return a ? a : yield* this.evaluate(node.right, scope)
        return a ?? (yield* this.evaluate(node.right, scope))
      }
      case 'ConditionalExpression':
        return (yield* this.evaluate(node.test, scope)) ? yield* this.evaluate(node.consequent, scope) : yield* this.evaluate(node.alternate, scope)
      case 'AssignmentExpression': {
        const op = node.operator as string
        if (op === '=') {
          const v = yield* this.evaluate(node.right, scope)
          if (v instanceof Closure && v.name === '' && node.left.type === 'Identifier') v.name = node.left.name
          yield* this.assignTo(node.left, v, scope)
          return v
        }
        const current = yield* this.evaluate(node.left, scope)
        if (op === '&&=' || op === '||=' || op === '??=') {
          const keep = op === '&&=' ? !current : op === '||=' ? !!current : current != null
          if (keep) return current
          const v = yield* this.evaluate(node.right, scope)
          yield* this.assignTo(node.left, v, scope)
          return v
        }
        const v = this.binary(op.slice(0, -1), current, yield* this.evaluate(node.right, scope))
        yield* this.assignTo(node.left, v, scope)
        return v
      }
      case 'SequenceExpression': {
        let v: Value
        for (const e of node.expressions) v = yield* this.evaluate(e, scope)
        return v
      }
      case 'MemberExpression': {
        const obj = yield* this.evaluate(node.object, scope)
        const key = yield* this.memberKey(node, scope)
        return this.getMember(obj, key, node)
      }
      case 'CallExpression': {
        let fn: Value
        let self: Value = undefined
        if (node.callee.type === 'MemberExpression') {
          self = yield* this.evaluate(node.callee.object, scope)
          const key = yield* this.memberKey(node.callee, scope)
          fn = this.getMember(self, key, node.callee)
        } else {
          fn = yield* this.evaluate(node.callee, scope)
        }
        const args = yield* this.arguments(node.arguments, scope)
        if (!(fn instanceof Closure) && !(fn instanceof HostFunction)) this.fail(`${this.describe(node.callee)} is not a function.`)
        return yield* this.callFunction(fn, args, self)
      }
      case 'NewExpression': {
        const ctor = yield* this.evaluate(node.callee, scope)
        const args = yield* this.arguments(node.arguments, scope)
        if (!(ctor instanceof HostFunction) || !ctor.constructible) this.fail(`${this.describe(node.callee)} can't be used with "new".`)
        return yield* this.callFunction(ctor, args, undefined)
      }
      case 'ThisExpression':
        return undefined
      case 'ChainExpression':
        return yield* this.evaluateChain(node.expression, scope)
      default:
        return this.fail(`"${node.type}" is not supported.`)
    }
  }

  /** a?.b and a?.() : stop at a null/undefined link. */
  private *evaluateChain(node: N, scope: Scope): Generator<symbol, Value, unknown> {
    const STOP = Symbol('stop')
    const walk = function* (this: Interpreter, n: N): Generator<symbol, Value, unknown> {
      if (n.type === 'MemberExpression') {
        const obj = yield* walk.call(this, n.object)
        if (obj === STOP || (n.optional && obj == null)) return STOP
        return this.getMember(obj, yield* this.memberKey(n, scope), n)
      }
      if (n.type === 'CallExpression') {
        let self: Value
        let fn: Value
        if (n.callee.type === 'MemberExpression') {
          self = yield* walk.call(this, n.callee.object)
          if (self === STOP || (n.callee.optional && self == null)) return STOP
          fn = this.getMember(self, yield* this.memberKey(n.callee, scope), n.callee)
        } else {
          fn = yield* walk.call(this, n.callee)
          if (fn === STOP) return STOP
        }
        if (n.optional && fn == null) return STOP
        const args = yield* this.arguments(n.arguments, scope)
        if (!(fn instanceof Closure) && !(fn instanceof HostFunction)) this.fail(`${this.describe(n.callee)} is not a function.`)
        return yield* this.callFunction(fn, args, self)
      }
      return yield* this.evaluate(n, scope)
    }
    const v = yield* walk.call(this, node)
    return v === STOP ? undefined : v
  }

  private *arguments(nodes: N[], scope: Scope): Generator<symbol, Value[], unknown> {
    const args: Value[] = []
    for (const a of nodes) {
      if (a.type === 'SpreadElement') args.push(...this.spreadable(yield* this.evaluate(a.argument, scope)))
      else args.push(yield* this.evaluate(a, scope))
    }
    return args
  }

  private spreadable(v: Value): Value[] {
    if (Array.isArray(v)) return v
    if (typeof v === 'string') return [...v]
    return this.fail('Only arrays and strings can be spread with "...".')
  }

  private *memberKey(node: N, scope: Scope): Generator<symbol, string | number, unknown> {
    if (!node.computed) return node.property.name
    const k = prim(yield* this.evaluate(node.property, scope))
    return typeof k === 'number' ? k : String(k)
  }

  private describe(node: N): string {
    if (node.type === 'Identifier') return node.name
    if (node.type === 'MemberExpression' && !node.computed) return `${this.describe(node.object)}.${node.property.name}`
    return 'This'
  }

  private binary(op: string, a: Value, b: Value): Value {
    switch (op) {
      case '===': return a === b
      case '!==': return a !== b
      case '==': return this.looseEquals(a, b)
      case '!=': return !this.looseEquals(a, b)
    }
    const x = prim(a) as number
    const y = prim(b) as number
    switch (op) {
      case '+': {
        const r = (x as unknown as string) + (y as unknown as string)
        if (typeof r === 'string' && r.length > 1_000_000) this.fail('String too long.')
        return r
      }
      case '-': return x - y
      case '*': return x * y
      case '/': return x / y
      case '%': return x % y
      case '**': return x ** y
      case '<': return x < y
      case '>': return x > y
      case '<=': return x <= y
      case '>=': return x >= y
      case '&': return x & y
      case '|': return x | y
      case '^': return x ^ y
      case '<<': return x << y
      case '>>': return x >> y
      case '>>>': return x >>> y
    }
    return this.fail(`Operator "${op}" is not supported.`)
  }

  private looseEquals(a: Value, b: Value): boolean {
    const objA = typeof a === 'object' && a !== null
    const objB = typeof b === 'object' && b !== null
    if (objA || objB) return a === b
    // eslint-disable-next-line eqeqeq
    return (a as unknown) == (b as unknown)
  }

  private assignName(name: string, value: Value, scope: Scope) {
    const b = scope.lookup(name)
    if (!b) {
      // Like sloppy-mode JavaScript: assigning an undeclared name makes a global.
      this.globals.vars.set(name, { value, constant: false })
      return
    }
    if (b.constant) this.fail(`${name} is a constant and can't be changed.`)
    b.value = value
  }

  private *assignTo(target: N, value: Value, scope: Scope): Generator<symbol, void, unknown> {
    if (target.type === 'Identifier') return this.assignName(target.name, value, scope)
    if (target.type === 'MemberExpression') {
      const obj = yield* this.evaluate(target.object, scope)
      const key = yield* this.memberKey(target, scope)
      this.setMember(obj, key, value)
      return
    }
    this.fail('Destructuring assignment is not supported yet.')
  }

  /* ---------------- objects ---------------- */

  getMember(obj: Value, key: string | number, node?: N): Value {
    if (obj === null || obj === undefined) this.fail(`Can't read "${key}" of ${obj}${node ? ` (${this.describe(node.object)})` : ''}.`)
    if (obj instanceof HostObject) return Object.hasOwn(obj.members, key) ? obj.members[key] : undefined
    if (Array.isArray(obj)) {
      if (key === 'length') return obj.length
      const i = typeof key === 'number' ? key : /^\d+$/.test(key) ? Number(key) : NaN
      if (Number.isInteger(i)) return obj[i]
      if (typeof key === 'string' && (ARRAY_SIMPLE.has(key) || ARRAY_CALLBACK.has(key))) return this.arrayMethod(obj, key)
      return undefined
    }
    if (typeof obj === 'string') {
      if (key === 'length') return obj.length
      const i = typeof key === 'number' ? key : /^\d+$/.test(key) ? Number(key) : NaN
      if (Number.isInteger(i)) return obj[i]
      if (typeof key === 'string' && STRING_METHODS.has(key)) {
        return host(key, (args) => (obj as unknown as Record<string, (...a: Value[]) => Value>)[key](...args.map(prim)))
      }
      return undefined
    }
    if (typeof obj === 'number') {
      if (key === 'toFixed') return host('toFixed', (args) => obj.toFixed(Math.min(20, Math.max(0, Number(args[0] ?? 0)))))
      if (key === 'toString') return host('toString', (args) => obj.toString(args[0] === undefined ? 10 : Number(args[0])))
      return undefined
    }
    if (isPlainObject(obj)) return Object.hasOwn(obj, key) ? obj[key] : undefined
    return undefined
  }

  setMember(obj: Value, key: string | number, value: Value) {
    if (Array.isArray(obj)) {
      if (key === 'length') {
        const n = Number(value)
        if (!Number.isInteger(n) || n < 0 || n > MAX_ARRAY) this.fail('Invalid array length.')
        obj.length = n
        return
      }
      const i = typeof key === 'number' ? key : /^\d+$/.test(key) ? Number(key) : NaN
      if (!Number.isInteger(i) || i < 0) this.fail(`Arrays only take whole-number positions (got "${key}").`)
      if (i >= MAX_ARRAY) this.fail(`Array too large (over ${MAX_ARRAY} items).`)
      obj[i] = value
      return
    }
    if (isPlainObject(obj)) {
      if (key === '__proto__') this.fail('"__proto__" is not allowed as a key.')
      obj[key] = value
      return
    }
    if (obj instanceof HostObject) this.fail(`${obj.name}.${key} can't be changed.`)
    this.fail(`Can't set "${key}" on ${typeOf(obj)}.`)
  }

  private arrayMethod(arr: Value[], key: string): HostFunction {
    const grow = (n: number) => {
      if (arr.length + n > MAX_ARRAY) this.fail(`Array too large (over ${MAX_ARRAY} items).`)
    }
    if (ARRAY_SIMPLE.has(key)) {
      return host(key, (args) => {
        switch (key) {
          case 'push': grow(args.length); return arr.push(...args)
          case 'unshift': grow(args.length); return arr.unshift(...args)
          case 'pop': return arr.pop()
          case 'shift': return arr.shift()
          case 'indexOf': return arr.indexOf(args[0], args[1] === undefined ? undefined : Number(args[1]))
          case 'lastIndexOf': return args[1] === undefined ? arr.lastIndexOf(args[0]) : arr.lastIndexOf(args[0], Number(args[1]))
          case 'includes': return arr.includes(args[0])
          case 'join': return arr.map((e) => (e == null ? '' : toText(e))).join(args[0] === undefined ? ',' : toText(args[0]))
          case 'slice': return arr.slice(args[0] === undefined ? undefined : Number(args[0]), args[1] === undefined ? undefined : Number(args[1]))
          case 'splice': grow(Math.max(0, args.length - 2)); return args.length === 1 ? arr.splice(Number(args[0])) : arr.splice(Number(args[0]), Number(args[1]), ...args.slice(2))
          case 'concat': {
            const out = arr.concat(...args.map((a) => (Array.isArray(a) ? a : [a])))
            if (out.length > MAX_ARRAY) this.fail('Array too large.')
            return out
          }
          case 'reverse': return arr.reverse()
          case 'fill': return arr.fill(args[0], args[1] === undefined ? undefined : Number(args[1]), args[2] === undefined ? undefined : Number(args[2]))
          case 'at': return arr.at(Number(args[0]))
        }
        return undefined
      })
    }
    // Methods that call back into the program.
    const self = this
    return hostBlocking(key, function* (args) {
      const fn = args[0]
      if (!(fn instanceof Closure) && !(fn instanceof HostFunction)) self.fail(`${key} needs a function.`)
      const callee = fn as Closure | HostFunction
      const call = (...a: Value[]) => self.callFunction(callee, a, undefined)
      switch (key) {
        case 'forEach':
          for (let i = 0; i < arr.length; i++) yield* call(arr[i], i, arr)
          return undefined
        case 'map': {
          const out: Value[] = []
          for (let i = 0; i < arr.length; i++) out.push(yield* call(arr[i], i, arr))
          return out
        }
        case 'filter': {
          const out: Value[] = []
          for (let i = 0; i < arr.length; i++) if (yield* call(arr[i], i, arr)) out.push(arr[i])
          return out
        }
        case 'find':
          for (let i = 0; i < arr.length; i++) if (yield* call(arr[i], i, arr)) return arr[i]
          return undefined
        case 'findIndex':
          for (let i = 0; i < arr.length; i++) if (yield* call(arr[i], i, arr)) return i
          return -1
        case 'some':
          for (let i = 0; i < arr.length; i++) if (yield* call(arr[i], i, arr)) return true
          return false
        case 'every':
          for (let i = 0; i < arr.length; i++) if (!(yield* call(arr[i], i, arr))) return false
          return true
        case 'reduce': {
          let i = 0
          let acc: Value
          if (args.length > 1) acc = args[1]
          else {
            if (arr.length === 0) self.fail('reduce of an empty array with no starting value.')
            acc = arr[i++]
          }
          for (; i < arr.length; i++) acc = yield* call(acc, arr[i], i, arr)
          return acc
        }
        case 'sort': {
          // Merge sort, calling the program's compare function.
          const sorted = [...arr]
          for (let width = 1; width < sorted.length; width *= 2) {
            for (let lo = 0; lo < sorted.length; lo += 2 * width) {
              const mid = Math.min(lo + width, sorted.length), hi = Math.min(lo + 2 * width, sorted.length)
              const merged: Value[] = []
              let i = lo, j = mid
              while (i < mid && j < hi) merged.push(Number(yield* call(sorted[i], sorted[j])) <= 0 ? sorted[i++] : sorted[j++])
              while (i < mid) merged.push(sorted[i++])
              while (j < hi) merged.push(sorted[j++])
              for (let k = 0; k < merged.length; k++) sorted[lo + k] = merged[k]
            }
          }
          for (let k = 0; k < sorted.length; k++) arr[k] = sorted[k]
          return arr
        }
      }
      return undefined
    })
  }

  /* ---------------- calls ---------------- */

  *callFunction(fn: Closure | HostFunction, args: Value[], self: Value): Generator<symbol, Value, unknown> {
    this.clock += CALL_COST
    if (fn instanceof HostFunction) {
      if (fn.blocking) return yield* (fn.impl as HostGenImpl)(args, self, this)
      return (fn.impl as HostImpl)(args, self, this)
    }
    if (this.depth >= MAX_CALL_DEPTH) this.fail(`Too many nested function calls (over ${MAX_CALL_DEPTH}). Is a function calling itself forever? A real Uno would crash much sooner: it has only 2 KB of memory.`)
    const node = fn.node
    const scope = new Scope(fn.scope, true)
    node.params.forEach((p: N, i: number) => {
      if (p.type === 'Identifier') this.declare(scope, p.name, args[i], false)
      else if (p.type === 'RestElement' && p.argument.type === 'Identifier') this.declare(scope, p.argument.name, args.slice(i), false)
      else if (p.type !== 'AssignmentPattern') this.fail('Destructuring parameters are not supported yet.')
    })
    for (let i = 0; i < node.params.length; i++) {
      const p = node.params[i]
      if (p.type === 'AssignmentPattern') {
        if (p.left.type !== 'Identifier') this.fail('Destructuring parameters are not supported yet.')
        this.declare(scope, p.left.name, args[i] === undefined ? yield* this.evaluate(p.right, scope) : args[i], false)
      }
    }
    const callerLine = this.line
    this.depth++
    let result: Value = undefined
    try {
      if (node.type === 'ArrowFunctionExpression' && node.expression) result = yield* this.evaluate(node.body, scope)
      else {
        this.hoist(node.body.body, scope)
        for (const s of node.body.body) yield* this.exec(s, scope)
      }
    } catch (e) {
      if (!(e instanceof ReturnSignal)) throw e // keep this.line at the failing line
      result = e.value
    } finally {
      this.depth--
    }
    this.line = callerLine
    return result
  }
}
