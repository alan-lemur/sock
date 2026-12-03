import { describe, expect, it } from 'vitest'
import { HostObject, Interpreter, NODE_COST, ProgramError, host, hostBlocking, toText, type Value } from './interpreter'

function run(code: string, extra: Record<string, Value> = {}) {
  const out: string[] = []
  const interp = new Interpreter(code, { print: host('print', (a) => void out.push(a.map((x) => toText(x)).join(' '))), ...extra })
  interp.start((i) => i.runTopLevel())
  interp.runUntil(1e12)
  return { out, interp }
}

describe('interpreter: language', () => {
  it('does arithmetic, strings and template literals', () => {
    const { out } = run(`
      const a = 7, b = 2;
      print(a + b, a - b, a * b, a / b, a % b, a ** b);
      let s = 'x=' + a;
      print(s, \`sum \${a + b}\`, s.length, s.toUpperCase());
    `)
    expect(out).toEqual(['9 5 14 3.5 1 49', 'x=7 sum 9 3 X=7'])
  })

  it('runs functions, closures, recursion and default parameters', () => {
    const { out } = run(`
      function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); }
      const counter = () => { let c = 0; return () => ++c; };
      const next = counter();
      next(); next();
      function greet(name = 'world') { return 'hi ' + name; }
      print(fact(6), next(), greet(), greet('bob'));
    `)
    expect(out).toEqual(['720 3 hi world hi bob'])
  })

  it('handles loops, break/continue, switch and try/catch', () => {
    const { out } = run(`
      let total = 0;
      for (let i = 0; i < 10; i++) { if (i === 2) continue; if (i === 6) break; total += i; }
      let w = 0; while (true) { w++; if (w > 4) break; }
      let d = 0; do { d++; } while (d < 3);
      function kind(x) { switch (x) { case 1: return 'one'; case 2: case 3: return 'few'; default: return 'many'; } }
      let caught = '';
      try { throw { message: 'boom' }; } catch (e) { caught = e.message; } finally { caught += '!'; }
      let err = '';
      try { undefinedThing(); } catch (e) { err = e.message; }
      outer: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { if (j === 1) continue outer; if (i === 2) break outer; } }
      print(total, w, d, kind(1), kind(3), kind(9), caught, err);
    `)
    expect(out).toEqual(['13 5 3 one few many boom! undefinedThing is not defined.'])
  })

  it('supports arrays, objects and their methods', () => {
    const { out } = run(`
      const xs = [5, 3, 9, 1];
      xs.push(4);
      const doubled = xs.map((x) => x * 2);
      const big = xs.filter((x) => x > 3);
      const sum = xs.reduce((a, b) => a + b, 0);
      xs.sort((a, b) => a - b);
      const o = { name: 'arm', joints: [1, 2] };
      o.speed = 3;
      let keys = '';
      for (const k in o) keys += k + ';';
      for (const v of [10, 20]) sum2 = (typeof sum2 === 'number' ? sum2 : 0) + v;
      print(xs.join('-'), doubled.length, big.join(','), sum, o.joints[1], keys, sum2, [1, [2, 3]].length);
    `)
    expect(out).toEqual(['1-3-4-5-9 5 5,9,4 22 2 name;joints;speed; 30 2'])
  })

  it('reports syntax errors with a line number', () => {
    expect(() => new Interpreter('let x = 1;\nlet y = ;', {})).toThrow(ProgramError)
    try {
      new Interpreter('let x = 1;\nlet y = ;', {})
    } catch (e) {
      expect((e as ProgramError).line).toBe(2)
    }
  })

  it('reports runtime errors with the line where they happened', () => {
    const { interp } = run(`let a = 1;\nfunction f() {\n  return a.b.c;\n}\nf();`)
    expect(interp.state).toBe('error')
    expect(interp.error?.line).toBe(3)
    expect(interp.error?.message).toMatch(/Can't read "c" of undefined/)
  })

  it('stops runaway recursion with a clear message', () => {
    const { interp } = run('function f() { return f(); }\nf();')
    expect(interp.state).toBe('error')
    expect(interp.error?.message).toMatch(/Too many nested function calls/)
  })
})

describe('interpreter: sandbox', () => {
  const escapes = [
    'window',
    'globalThis',
    'document',
    'fetch',
    'eval',
    'Function',
    'require',
    'process',
  ]
  for (const name of escapes) {
    it(`can't see ${name}`, () => {
      const { interp } = run(`${name};`)
      expect(interp.state).toBe('error')
      expect(interp.error?.message).toMatch(/is not defined/)
    })
  }

  it("can't reach constructors or prototypes", () => {
    const { out } = run(`
      print(typeof [].constructor, typeof ''.constructor, typeof (() => 1).constructor, typeof ({}).constructor, typeof [].__proto__, typeof (5).constructor);
    `)
    expect(out).toEqual(['undefined undefined undefined undefined undefined undefined'])
  })

  it("can't change or extend host objects", () => {
    const { interp } = run('Serial.println = 5;', { Serial: new HostObject('Serial', { println: host('println', () => undefined) }) })
    expect(interp.state).toBe('error')
    expect(interp.error?.message).toMatch(/can't be changed/)
  })

  it('rejects unsupported syntax clearly', () => {
    expect(run('class A {}').interp.error?.message).toMatch(/Classes are not supported/)
    expect(run('const {a} = {a: 1};').interp.error?.message).toMatch(/Destructuring/)
  })
})

describe('interpreter: board time', () => {
  it('pauses a busy loop when the clock reaches the deadline, and resumes', () => {
    const interp = new Interpreter('let n = 0; while (true) { n++; }', {})
    interp.start((i) => i.runTopLevel())
    interp.runUntil(1000)
    const at1 = interp.clock
    expect(at1).toBeGreaterThanOrEqual(1000)
    expect(at1).toBeLessThan(1000 + 20 * NODE_COST)
    interp.runUntil(5000)
    expect(interp.clock).toBeGreaterThanOrEqual(5000)
    expect(interp.state).toBe('running')
  })

  it('lets a blocking host function (delay) move the clock and pause', () => {
    const log: number[] = []
    const interp = new Interpreter('for (let i = 0; i < 3; i++) { mark(); wait(1000); }', {
      mark: host('mark', (_a, _s, it) => void log.push(it.clock)),
      wait: hostBlocking('wait', function* (a, _s, it) {
        it.clock += Number(a[0])
        yield* it.wait()
      }),
    })
    interp.start((i) => i.runTopLevel())
    interp.runUntil(1500)
    expect(log.length).toBe(2) // the second mark happens at ~1000 µs, the third waits until ~2000 µs
    interp.runUntil(2500)
    expect(log.length).toBe(3)
    expect(log[1] - log[0]).toBeGreaterThanOrEqual(1000)
    expect(log[1] - log[0]).toBeLessThan(1030)
  })
})
