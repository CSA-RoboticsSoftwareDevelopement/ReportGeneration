# ReportGenix engineering calculation implementation

## Calculation boundary

Calculations are ordinary Python expressions inside report section builders in [engine.py](../proj/engine.py), evaluated when HTML/PDF/Word content is built. There is no dedicated calculation endpoint, solver process, geometric mesher or stress-analysis engine. The engineer supplies stresses, deformations, modal frequencies, participation results and plots from external analysis. The application computes selected forces and connection capacities and inserts the results into report narrative/tables.

This document records the formulas as implemented. It does not independently validate their engineering correctness, interpretation of the named standards or suitability for a particular trailer. No standards research or engineering certification was undertaken.

```mermaid
flowchart LR
    A[Selected standard and clause strings] --> B[resolve calculation template]
    C[Copied material properties] --> D[Ctx numeric values]
    E[ATM geometry and engineer-entered results] --> D
    B --> F[Section builder a1 through a7]
    D --> F
    F --> G[Algebraic outputs and verdict wording]
    F --> H[Warning list]
    G --> I[HTML blocks and PDF story]
    H --> J[Export X-Warnings header]
    I --> K[Final PDF or raster DOCX]
```

## Shared inputs and selection

`GENERAL` defines `atm` in kg; material `fu` and `fy` in MPa, `young` in GPa, `nu` dimensionless and `rho` in kg/m³. `Ctx.raw()` uses root properties first and falls back to the first material row when root values are blank. `Ctx.materials()` accepts current multi-row and legacy single-material shapes. There is no per-part material assignment in the strength expressions: listing several grades does not automatically associate each component with the correct grade.

`Ctx.n()` first tries float conversion, then extracts the first numeric token after recognizing thousands separators. Missing/unparseable inputs become None. Negative, zero, infinite or out-of-domain values are not universally rejected. Truthiness guards used in many formulas treat zero as absent. A numeric field control in React is not a substitute for server validation.

`_resolve_calculation_template()` matches specific clause numbers first, then phrases: 14.2.1.1.1→a1, 14.2.1.2.1→a2, 14.2.1.3.1→a3, 14.2.2.1/drawbar dynamic/D-value→a4, 14.4/safety chain→a6, coupling attachment/plate/bolts→a7, AS 4100/structural strength→a5, then generic longitudinal/transverse/vertical phrases. It does not evaluate the library's `formula_expr` as code. ATM bound columns are returned by the library but are not a universal applicability gate in these builders.

`_analysis_sections_for_report()` assigns IDs by compliance row position (`a1`…`a7`, then `analysis-8` etc.) and chooses a calculation template separately. `_dynamic_key()` remaps `aN_...` values to the active analysis ID, but `sc_` and `cp_` inputs remain shared. Reordering rows can change the meaning of position-indexed input data. `_dynamic_analysis_heading()` returns hardcoded titles for positions 1–7, which can disagree with the matched calculation. Unknown standards get generic text/results/images, not synthesized formulas.

## Static load cases a1 through a3

Source: `STATIC`, `sec_static(n)`, `strength_block()`, `deform_text()`.

| Case | Required force input | Expression and units | Narrative boundary conditions |
| --- | --- | --- | --- |
| a1 longitudinal tension/compression | ATM m, kg | F = 1.5 × 9.81 × m N | Horizontal longitudinal force at coupling holes; hanger-hole faces fixed in all degrees of freedom |
| a2 transverse thrust | ATM m, kg | F = 0.5 × 9.81 × m N | Transverse coupling loading; fixed hanger holes |
| a3 vertical tension/compression | ATM m, kg | F = 0.5 × 9.81 × m N | Vertical coupling load with equal downward chassis load; fixed hanger holes |

Each also accepts `aN_stress` (maximum Von Mises stress in MPa), `aN_loc` and `aN_def` (mm). Four image slots carry loading/constraints, stress, probe and displacement evidence. Load narrative and results are assembled around these inputs; the application does not verify that uploaded plots use the stated loads or constraints.

Shared strength check: design limit = `0.9 × fy`. If both stress and limit are available and stress > limit, a warning and red review sentence are added. Otherwise the implementation emits a statement that the trailer satisfies design strength. The latter branch includes missing stress or missing yield strength, so positive wording is not proof that a check ran. Equality is accepted by this branch. `deform_text` only reports entered displacement; it applies no deflection threshold.

There is no general FOS calculation in `strength_block`; dividing design capacity by stress would be a new feature, not an existing output to infer.

## Dynamic drawbar case a4

Source: `sec_a4()`.

| Input | Meaning |
| --- | --- |
| `atm` | Trailer ATM in kg |
| `tow_mass` | Towing vehicle mass T in tonnes |
| `a4_stress`, `a4_loc`, `a4_def` | Entered structural results |
| `a4_nmodes`, `a4_mass` | Number of modes and mass participation |
| `a4_f1`, `a4_f2` | Entered frequencies, Hz |
| `a4_xpart`, `a4_ypart` | Entered participation percentages |
| `a4_hloc`, `a4_nstress` | Harmonic location and normal stress, MPa |

Implemented expressions:

```text
C = ATM / 1000                       trailer mass in tonnes
dc = 9.81 * T * C / (T + C)         numeric D-value in kN
displayed D = dc * 1000             N
horizontal harmonic force = dc * 600 N
```

The last expression represents 0.6 × D in newtons. Both T and C must be truthy to evaluate; nonphysical negatives or `T + C = 0` are not guarded comprehensively.

Modal and harmonic outputs are reported from input, including plots for modes, participation, load, frequency responses and stress/displacement. No eigenvalue/harmonic computation occurs. Narrative states that response is within acceptable values up to 35 Hz without computing a frequency-dependent acceptance test.

Fatigue verdict is a hardcoded normal-stress comparison to 82 MPa: `a4_nstress <= 82` produces a more-than-two-million-cycles sentence; higher values add a warning/review sentence. The surrounding paragraph also says stress is significantly below yield and indicates at least two million cycles without conditionally removing those statements on failure. The 82 MPa limit, two million cycles and 35 Hz wording are template constants, not library-derived values or independently checked here.

## Structural case a5

Source: `sec_a5()` and `strength_block()`.

The narrative specifies simultaneous 1G vertical and 1G horizontal loading. It computes a local `v1 = 9.81 × ATM` when ATM is present, but the current section text primarily presents the 1G conditions and entered evidence rather than exposing a separate solver-derived load result. Inputs are `a5_stress`, `a5_loc`, `a5_def` and corresponding load/reaction/displacement/stress/probe images. The same `0.9 fy` check applies, with the same missing-input positive-wording limitation. Reactions are images supplied by the engineer, not equilibrium outputs calculated by this application.

## Safety chain attachment case a6

Source: `sec_a6()`.

| Input | Unit and use |
| --- | --- |
| `atm` | kg, global demand |
| `sc_t` | mm, plate/RHS thickness |
| `sc_d` | mm, hole clearance diameter |
| `sc_n` | Bolt count carrying chain |
| `fy` | MPa, bearing comparison material value |
| `sc_img` | Evidence image |

```text
longitudinal force F = 9.81 * ATM             N
vertical force = F / 2                      N
force per bolt = F / sc_n                    N
bearing stress = force per bolt / (sc_t*sc_d) MPa
safety factor = fy / bearing stress
```

Bearing is evaluated when force/count/thickness/diameter are truthy. If bearing stress and fy are available, strict `< fy` yields a passing narrative and FOS; otherwise a failing warning is added. Equality fails here, unlike the shared structural check. Missing inputs produce placeholders. Placement either side of the drawbar centreline is asserted in static wording, not derived from geometric input.

The current builder always appends `_weld_page()`. The older `sc_weld` optional selection expected by an existing test is not used by the current function.

## Weld worksheet

Source: `_weld_page()`.

Inputs: `sc_fuw` electrode tensile strength MPa (schema default 430), `sc_leg` minimum fillet weld leg size mm, `sc_wlen` weld length mm, and optional `sc_p` applied force N. Default force is half the ATM weight, not the longitudinal force used in the preceding bearing check.

```text
tt = 0.707 * sc_leg                       throat thickness, mm
L = sc_wlen / 1000                        weld length, m
kr = 1.0                                 if L <= 1.7
kr = 1.2 - 0.2 * L / 1.7                 if 1.7 < L <= 8
kr = 0.6                                 if L > 8
vw = 0.6 * sc_fuw * kr                    nominal weld strength, MPa
phi = 0.6
design strength = phi * vw                MPa
P = sc_p if parsable else 0.5*9.81*ATM     N
A = tt * sc_wlen                          mm²
display-rounded A = float(format(A*1e-6, '.3e')) * 1e6
applied shear = P / display-rounded A     MPa
FOS = design strength / applied shear
Safe iff applied shear < design strength
```

The area is deliberately rounded to the worksheet's displayed four significant figures before computing shear. FOS requires nonzero shear, but shear division itself only tests that P and A are not None; zero weld area can raise division by zero. No positive-length/throat/force gate or minimum leg-size selection from a standard table is implemented. The piecewise `kr` expression and its boundary behavior need independent engineering review; documenting it does not endorse it.

If the strict comparison fails, the worksheet adds `Analysis 6: weld shear stress >= design weld strength` to warnings. The text displays an allowable `≤` equation while executable verdict uses `<`. Worksheet electrode/standard descriptions and capacity factor are fixed wording/constants; selecting a different weld material category does not automatically resolve every assumption.

## Coupling and bolt bearing case a7

Source: `sec_a7()`.

Inputs: ATM kg; `cp_n` bolt count; `cp_bolt` descriptive metric size; `cp_grade` label; `cp_t` plate thickness mm; `cp_d` clearance diameter mm; `cp_df` bolt diameter mm; `cp_ae` edge distance mm; global material `fu` MPa; coupling image `cp_img`.

If `cp_df` is absent, one unambiguous `M<number>` occurrence in `cp_bolt` is parsed. Explicit diameter wins. Grade text is printed as an assumption; there is no general bolt shear/tension capacity computation from grade.

```text
pulling force F = 1.5 * 9.81 * ATM             N
force per bolt = F / cp_n                      N
compressive bearing stress = per/(cp_t*cp_d)   MPa
stress safety factor = fu / bearing stress

Vb1 = 3.2 * cp_df * cp_t * fu                  N
Vb2 = cp_ae * cp_t * fu                        N
governing nominal capacity = min(Vb1,Vb2)/1000 kN
design capacity = 0.9 * governing              kN
applied bearing force = per / 1000             kN
capacity safety factor = design / applied
```

The first comparison is strict bearing stress `< fu`; exceeding/equal strength adds a review warning. The later ply-in-bearing check accepts `applied <= design`. Both capacities must exist before the governing capacity/verdict is emitted. Missing edge distance therefore prevents a positive ply-capacity verdict, covered by an existing test. Nonzero/positive and integer-count checks are incomplete; `ok()` checks only None for capacities. This implementation does not establish net section, tear-out, slip, fatigue of bolts, bolt interaction or all failure modes implied by a broader connection assessment.

## Reporting and compliance semantics

`c.num()` renders computed values or a grey calculated placeholder; `c.nv()` renders linked input values. Red failure text and `c.warn` coexist with editable report text. The warning list is URL-encoded JSON in `X-Warnings` for `/api/generate`. It does not block download, and the main `generate()` frontend handler does not parse or display that header. User-editable conformity defaults to `Full Compliance` and is not automatically recomputed from these warning results. `sec_concl()` unconditionally states that assessed components satisfy strength and fatigue requirements. Thus summary status, check expressions, custom wording and conclusion can disagree.

Other hardcoded report assumptions include new/undamaged condition, maintenance wording, fixed certifier identity/contact text and five-year validity wording. They are report content, not verified properties of a particular project or authenticated signing action.

The optional HTML master adapter has its own coupling formula subset and uses `410 / stress` for its safety-factor token, rather than the selected `fu`. This differs from `sec_a7` and should be reconciled before treating both exports as equivalent calculations.

## Verification and extension requirements

Existing tests cover metric bolt parsing, material-list fallback, missing edge distance, applicant/address rendering and a now-outdated weld prompt. They do not establish complete formula/standard compliance. The current weld test fails at its initial legacy prompt assertion; later expectations in that test were not reached.

For a future change, separate calculation inputs/results/verdicts from rendering; enforce finite positive quantities, integer counts and explicit units; represent incomplete checks explicitly; bind material choice to each assessed part; use stable analysis identity independent of row order; remove unconditional pass wording; and add independent engineering-approved test vectors for normal, boundary, incomplete and failure cases. These are proposed improvements, not current capabilities.
