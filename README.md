# SOCK

Build it, then test it: a 3D design-and-test tool for engineers, using real units, real materials and real engineering results.

## Run it

```bash
npm install      # once, or after pulling new dependencies
npm run dev      # start the app, then open the address it prints
npm test         # run the automated tests
```

## Conventions

- Everything is stored in SI units (meters, kilograms, newtons, pascals). Values are converted only for display.
- In the 3D scene, 1 unit = 1 meter and Y points up.

## Folders

| Folder | What lives there |
|---|---|
| `src/app/` | The app shell: menu bar, options bar, toolbar, panels, status bar, shortcuts |
| `src/ui/` | Theme colors and shared widgets |
| `src/viewport/` | The 3D view |
| `src/core/` | Plain TypeScript engineering logic: units, materials, parts, design model, mass properties, file format. No React or 3D code here. |
| `src/analysis/` | Structural results of a test: joint/contact forces from equilibrium, frame model per assembly, stresses, failures, report. |
| `src/solver/` | The structural solver: 3D frame analysis by the direct stiffness method, plus the plug-in interface for future solvers. No React. |
| `src/sim/` | The physics simulation (Rapier): turns a design + test setup into bodies, joints, motors and loads. No React. |
| `src/electronics/` | Boards, wiring and code: the sandboxed program interpreter, the Arduino functions, circuit checks, and the electrical model (batteries, motor drivers, servos, sensors). No React. |
| `src/editor/` | The design being edited: undo/redo store, editing actions, save/open/autosave |
| `src/app/panels/` | Properties, Parts Library, Materials, Layers, Console, Wiring, Code (typed and Blocks), Serial Monitor, Controls |

## Milestones

- [x] 0. Setup and hello-world 3D scene
- [x] 1. Editor: placement, parts library, materials, undo, save/load
- [x] 2. Test mode: physics, joints, motors, loads, clamps
- [x] 3. Results: stress coloring, failures, graphs, safety factor report
- [x] 4. Structural frame solver, validated against textbook answers (built before 3)
- [x] 5. Electronics and code: Arduino boards, wiring, Arduino-style code or Blocks, Serial Monitor, batteries, motor drivers, servos, sensors
- [ ] 6. Import/export and units toggle
- [ ] 7. Web release: GitHub Pages, works offline, example projects

## Accuracy notes (Milestone 1)

- Beam cross-section areas include corner/root radii and match EN 10219 / EN 10365 handbook values within 1% (see `src/core/parts.test.ts`).
- Material values are typical handbook numbers. Each material is tagged *reliable*, *variable* or *rough* in the app.
- Motors, hinges, pistons and springs use the mass you type from a datasheet.
- Gear mass uses the pitch circle as a solid disc (about 5% off). Wheels are solid discs.

## Physics validation (Milestone 2)

`src/sim/physics.test.ts` runs small designs and compares them with textbook answers:

| Check | Textbook answer | Measured error |
|---|---|---|
| Free fall | h = ½gt² | +0.02% |
| Pendulum period | T = 2π√(I/mgd) | < 0.01% |
| Mass on spring | T = 2π√(m/k) | −0.01% |
| Motor spin-up / final speed | τ = Iω₀/T_stall, ω → ω₀ | +0.6% / +0.04% |
| Piston speed / stroke | x = v·t, stops at stroke | −0.2% / 0.0% |
| Block on slope | slides iff tan θ > μ | +0.02% |

Motion of jointed mechanisms is labeled *estimate (validated)*. Impacts and wind are *rough*: collision shapes are simplified and drag uses box outlines with Cd = 1.1. Stress numbers never come from the physics engine.

## Structural solver validation (Milestone 4)

`src/solver/frame.test.ts` (all match to better than 1 part in 10⁹):

- Cantilever, tip load: δ = PL³/3EI, θ = PL²/2EI, M = PL (both bending axes)
- Simply supported, center load: δ = PL³/48EI, M = PL/4
- Simply supported, uniform load: δ = 5wL⁴/384EI
- Propped cantilever (indeterminate): R = 5P/16, M = 3PL/16
- Axial bar δ = PL/EA; shaft twist φ = TL/GJ
- 3D L-bracket (bending + torsion): δ = P(a³+b³)/3EI + Pab²/GJ
- Triangular truss by the method of joints
- An unsupported structure is reported as a mechanism

`src/core/sections.test.ts` checks section properties against EN 10365 / EN 10219 steel tables (IPE 100, SHS 40×40×3, CHS 48.3×3.2) within 1–3%.

## Electronics validation (Milestone 5)

`src/electronics/*.test.ts`:

| Check | Expected | Measured |
|---|---|---|
| Blink timing (`delay(500)`) | LED toggles every 0.500 s | exact (board clock runs in step with physics) |
| PWM motor speed (`analogWrite(128)`) | ω = 128/255 · ω₀ | within 1% |
| Battery sag under load | V = V_oc − I·R | matches I·R |
| Ultrasonic distance | echo = 2d / 343 m/s | within 1 mm |
| Servo travel 90° → 45° | ≥ 45°/speed, settles within 3° | 0.12 s, settles |
| Brown-out | board resets below 4.0 V, restarts at 4.3 V | resets and restarts |
| IMU at rest / tilted | 1 g on Z, tilt angle | within datasheet noise |

Programs are written in JavaScript syntax with the Arduino functions (`pinMode`, `digitalWrite`, `delay`, `Serial`, `Servo`, ...). They run in a sandbox: no access to the page, the network or files. Each statement costs about 1 µs of board time, so loops without `delay` still advance the clock.

## Results (Milestone 3)

For every recorded frame of a test, SOCK finds the forces in every joint and contact from each body's equation of motion (Newton–Euler), then solves each welded/bolted assembly with the frame solver, including inertia (d'Alembert) loads. Beams are colored by utilization (stress ÷ limit) or von Mises stress; the first time a part reaches its limit is logged with the loads acting on it. `src/analysis/analysis.test.ts` checks cantilever root stress against σ = M·c/I within 1%, near-zero stress in free fall, and that every body balances.
