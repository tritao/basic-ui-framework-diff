# Market — one catalog, twelve web UIs

Compare touch scrolling, typing, filtering and basket updates on the same device. Each implementation runs independently on Cloudflare Workers.

| Demo | Source | List and search |
| --- | --- | --- |
| [GPUI](https://gpui-hello-world.vendefy.workers.dev/) | [Rust](gpui-web/src/main.rs) | uniform_list and a custom field adapted from the GPUI example |
| [Native Shell](https://nativeshell-market.vendefy.workers.dev/) | [TSX](nativeshell-web/App.tsx) | List and Input from NSH |
| [Flutter](https://flutter-market.vendefy.workers.dev/) | [Dart](flutter-web/lib/main.dart) | ListView.builder and TextField |
| [Svelte](https://svelte-market.vendefy.workers.dev/) | [Svelte](svelte-web/src/App.svelte) | Virtualized DOM rows and a native HTML input |
| [Avalonia](https://avalonia-market.vendefy.workers.dev/) | [C#](avalonia-web/Program.cs) | ScrollViewer with virtualized rows and TextBox |
| [Uno Platform](https://uno-market.vendefy.workers.dev/) | [C#](uno-web/Market.cs) | WinUI ScrollViewer and TextBox with Skia rendering |
| [Dioxus](https://dioxus-market.vendefy.workers.dev/) | [Rust](dioxus-web/src/main.rs) | Virtualized DOM rows and a native HTML input |
| [Dioxus Blitz](https://dioxus-blitz-market.vendefy.workers.dev/) | [Rust](dioxus-blitz-web/src/lib.rs) | Blitz canvas via Vello WebGL2, HTML search field on touch devices |
| [LynxJS](https://lynx-market.vendefy.workers.dev/) | [ReactLynx](lynx-web/src/index.tsx) | Virtualized scroll-view and x-input on Lynx for Web |
| [Coi](https://coi-market.vendefy.workers.dev/) | [Coi](coi-web/src/App.coi) | Keyed DOM rows, scroll events and a native HTML input |
| [egui](https://egui-market.vendefy.workers.dev/) | [Source](egui-web/src/lib.rs) | ScrollArea::show_rows and TextEdit via eframe WebGL |
| [Slint](https://slint-market.vendefy.workers.dev/) | [Source](slint-web/src/app.slint) | Flickable with virtualized rows and TextInput via FemtoVG |

Each catalog starts with 10,000 rows and grows in batches of 10,000. Twenty sample products repeat with unique SKUs. Try flinging the list, typing “apple”, searching for #000005, adding two units, removing one and reviewing the basket. Reload to clear the basket. All state stays in memory.

The rAF/s overlay counts browser animation callbacks during interaction and for three seconds afterward. It cannot measure framework paint rate or input latency. Compare on the same device and browser with the same cache state.

See each folder's README for build instructions. To deploy your own copy, choose unique Worker names in each wrangler.toml and run Wrangler from the individual app folder.

## Automated browser benchmarks

The [benchmark runner](benchmarks/README.md) measures catalog readiness, CPU and scroll pacing in isolated headless Chrome profiles. It generates separate DOM and canvas/GPU tables and reports default accessibility-tree coverage alongside them.
