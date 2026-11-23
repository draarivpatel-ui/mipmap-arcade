# Engineering Notes

## What this is

`mipmap-arcade` is an arcade racer called LodZero. The whole thing is an engine-free HTML5 canvas program: no game engine, no graphics library, zero dependencies, no build step. All logic is in `engine.js` (works in the browser and in Node), the page glue is in `app.js`, and the look is in `styles.css`.

Live: https://aariv.me/mipmap-arcade/ (served by GitHub Pages from `main`).

## Hack Club Mipmap

Hack Club Mipmap (https://mipmap.hackclub.com/, read on 2026-10-25) is a program for ages 13 to 18 that asks for a video game made without a game engine. Hours come from Hackatime, and the program has its own rules about how entries are written and how hours count.

- This repository is a reference build. It is not a Mipmap entry and has not been submitted to Mipmap.
- Anyone entering a game should read the current rules on the program page and ask in the `#mipmap` Slack channel which tier a canvas software rasterizer with a pseudo 3D ground plane counts as, before assuming Quebec or Sierra.

## What was verified

On the current version (2026-11-22, after the anisotropic lab was added):

- `npm test` (which runs `node --test`) runs 409 tests across five files: `engine.test.js` (133), `aniso-lab.test.js` (175), `dom-smoke.test.js` (71), `wcag-shortcuts.test.js` (18), `filter-lab.test.js` (12). All pass under `nice -n 15`.
- `hark_honesty_and_defect_harness.py --audit` reports 0 violations across 14 files, and a byte-level scan finds 0 em/en dashes.
- A zero-dependency CDP audit in headless Chromium (`--headless=new --mute-audio`, throwaway profile) at 1440x900 and 390x844 found no console errors, no page exceptions, no failed or external requests (25 requests, all same-origin) and no horizontal overflow.
- At both sizes, real dispatched pointer clicks hit the intended controls: Measure five modes fills the comparator table and both charts, a point row applies point sampling, an aniso8 row highlights the aniso selection while the playable mode stays put, a bilinear chart bar applies bilinear, a footprint chart marker prints its row detail, Compare five tracks fills all five rows, a Load button sets track seed 42, Verify digest reports `Digest verified. A one-field tampered copy was rejected.`, and the self-test button reports `20 of 20 passing.` with 20 list items. On mobile, three clicks had to be retried once because the first `scrollIntoView` call undershot; the second attempt at the corrected position landed every time.
- A real `Page.reload` (not a hash-only navigation) restores every field in a `#ma=` bookmark: mode, texture seed, track seed and split. An aniso8 bookmark keeps the aniso row selected while the game stays playable in the prior mode, and a second bookmark of point/mode 0/tex 3/seed 7/split 40 also round-tripped.
- The five-mode numbers on the README come from `measureAnisoAliasing` on the built-in detail texture (seed 7, 256 px): point 10.5/15.4/30.2 RMSE, bilinear 5.8/9.4/26.4, trilinear 5.8/9.4/10.9, aniso4 5.8/3.4/8.8, aniso8 5.8/3.3/6.9; PSNR all 22.2/24.4/28.9/32.8/34.0 dB; flicker 15.5/7.8/5.0/4.8/4.7.

On the 2026-11-15 version, before the anisotropic lab existed (superseded by the above):

- `node --test` ran 210 tests at the time; the filter lab was loaded headless at three widths with no console errors or overflow.

On the original 2026-10-25 version, before the filter lab existed (not rerun since):

- The planted defect runner (`--planted-defects ... --count 25`) caught every injected mutation. The audit flag and the planted defect flag are two separate commands.
- The page was loaded in a real Chrome. The game boots, the pace car drives, a keypress takes over, the sampling modes change the picture, and there were no console errors. Point sampling visibly shimmers and noises up the distant ground. Trilinear does not.
- A mutation sweep of my own (every operator the harness uses, not only the first 25) was run against `engine.js` and `app.js`. See "Mutation testing" below.

## What was not verified

- No human has played it. There was no human playtesting, only automated tests and a screenshot review.
- No test on a real phone. The touch buttons are wired and covered by the stand-in DOM tests, but real touch hardware was not used.
- WebAudio was exercised only against a stand-in object. The sound has not been heard by a person.
- Performance numbers: a frame takes a few milliseconds in headless Chrome on this Mac at 480 by 270. A weaker device was not measured.
- Accessibility was checked by reading the markup and with automated rules, not with a screen reader.

## Design decisions worth knowing

- The "3D" is floor casting: every pixel under the horizon is mapped onto the ground plane, which makes the texture footprint exact and makes the filter choice visible. Sprites (car, pylons, cells, gates) are drawn on top with a small projection helper.
- The track is a smooth radius function sampled into a Catmull-Rom spline, so it never crosses itself. A distance field baked from the track makes road edges crisp from a tiny texture.
- Tires cannot turn the car faster than grip allows, unless the player is deliberately drifting. I found this while testing, because without the cap, full lock at speed spun the car in place and drift could never charge.
- Ghosts are stored as inputs, not positions. Replaying the same inputs through the same fixed step gives the same run, collisions included. A test replays a 40 second mixed run and compares a hash of the final state.
- Every colour and font is a CSS custom property. `app.js` reads those properties at runtime for the canvas. No em dashes, en dashes, emoji or uppercase kickers appear anywhere, and a test scans the repo for them.
- The favicon is a separate `favicon.svg` and carries its own literal colours, because an icon file cannot read the page's custom properties.

## Mutation testing

`hark_honesty_and_defect_harness.py --planted-defects` copies the repo, flips operators in the root `.js` files one at a time (`===`, `!==`, `>=`, `<=`, `true`, `false`, `+ 1`, `- 1`) and checks that `npm test` fails each time. It only runs the first N mutations of the first file it finds, so I also ran the same operators over every site in both files.

Rules this forced on the code: no loops that could hang under a flipped comparison, no operators hidden inside comments, and no number literals that make a mutation equivalent.

## Commands

```
node --test
python3 "../../hark_honesty_and_defect_harness.py" --audit .
python3 "../../hark_honesty_and_defect_harness.py" --planted-defects . --count 25
```

The harness path is `Hark-Hackathons/hark_honesty_and_defect_harness.py` relative to the repos folder.
