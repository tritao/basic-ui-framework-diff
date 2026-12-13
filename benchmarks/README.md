# Market browser benchmark

Run from the repository root with Node.js 20+, Chrome on Linux, and ImageMagick's `convert` command.

```sh
node benchmarks/run.mjs
node benchmarks/report.mjs > benchmarks/results/report.md
```

Pass demo IDs to run a subset. Run one benchmark at a time to keep CPU measurements comparable.

```sh
node benchmarks/run.mjs --out benchmarks/results/smoke --idle-ms 5000 --screenshots svelte haxeon
node benchmarks/report.mjs benchmarks/results/smoke/results.json
```

`--chrome /path/to/chrome` selects the Chrome executable. The default uses ANGLE SwiftShader. On Linux with Intel graphics, a working X11 display and Mesa, use `--gpu intel-gl` for accelerated headless Chrome. Both modes verify the actual renderer. Keep separate output directories for each configuration. Use the same idle window length when comparing runs. The default is 12,500 ms and `--idle-ms` can shorten it for a test run. `--trace` records a separate scroll burst after the CPU tests. `--screenshots` saves the catalog and before/after scroll images. Raw JSON includes browser and renderer details and is written after each demo, including failures.

## What the numbers mean

- **Catalog ready** measures from cold navigation to the first screenshot containing the catalog's green action marker. Screenshot polling and readback introduce uncertainty, so treat decimals as measurement resolution. This checks visible catalog readiness. Asset loading can continue afterward.
- **Idle CPU** sums Chrome process CPU time and scales the last settled window to one minute. JSON also includes the earlier settling window and any retries. Hidden tabs settle for 2.5 seconds before the first window. The runner tries up to four settled hidden windows and up to two settled visible windows. The runner verifies tab visibility and records the type and PID of processes that disappear. The report explains unavailable idle measurements. CPU time measures workload, with multiple cores able to contribute concurrently.
- **Scroll CPU** is median browser CPU per burst of 24 wheel events, each requesting 84 CSS px at nominal 50 ms intervals. It includes a 350 ms settling period. The runner checks for a change in the catalog region, pools callback gaps from verified bursts, and allows one retry per demo if a burst is invalid. The screenshot check verifies apparent movement. Actual distance and displayed frame cadence require separate measurement.
- **Ranking** sorts within each renderer group by weighted ordinal ranks. Gaps over 25 ms count for 40%, scroll CPU for 30%, catalog readiness for 20%, and visible idle CPU for 10%. A row needs all three verified scroll bursts and all scoring metrics to rank. Scores depend on which demos ran.
- **Accessibility** reports named controls and textbox exposure from the default Chrome accessibility tree after scrolling. It is separate from the performance score and covers tree exposure only. Keyboard workflows and screen-reader behavior need their own checks.

Update [demos.json](demos.json) to add a deployment. Each entry can override the catalog marker crop, readiness timeout, scroll verification crop, and wheel coordinates. Crops use ImageMagick geometry on the fixed 1280 × 800 viewport. Haxeon is an external deployment.
