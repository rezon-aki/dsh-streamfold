# dsh-streamfold

[![license](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![format](https://img.shields.io/badge/format-DSH%20bundle-blueviolet.svg)](cordis.patch.yml)
[![npm](https://img.shields.io/badge/npm-dsh--streamfold-CB3837.svg)](https://www.npmjs.com/package/dsh-streamfold)

> The newest thinking window stays open while the rest of the process folds into one summary; when a turn finishes, the view glides back to your prompt. Folding advances per frame, and folded content stays Ctrl+F searchable.

![Demo (20 s): only the newest thinking window stays open while the rest folds into one summary, and a finished turn glides back to your prompt](https://github.com/rezon-aki/dsh-streamfold/blob/main/screenshots/03-demo.webp?raw=true)

> Recorded on 0.7.11; it does not show the setting added in 0.7.13, "When the answer fills the screen" (Stop and read / Settle on the prompt).

## Why it exists

In a long conversation, tool calls and reasoning drown out the prose. The official Compact mode also stops folding while a session still has unloaded history, so it cannot help until everything is loaded. This plugin enhances the official transcript and folds on its own terms, independent of whether history has finished loading:

- **Process no longer drowns the prose**: past turns collapse into a single "N rows folded · click to expand" line.
- **What you want to watch stays visible**: while a turn runs, only the newest thinking window stays open — capped height, scrolling inside itself.
- **No scrolling back after a turn**: when it finishes, the view glides back to the message that started it.

**How folding with the switch on differs from the official "Work details" four modes**

| | Official "Work details" four modes | This plugin's streaming fold (switch on) |
| --- | --- | --- |
| When it folds | Only once history has loaded; folding stalls while history is still loading | Folds on its own terms, independent of history loading |
| Thinking while running | Process rows fold too — you see the summary | Only the running turn's newest thinking window stays open (capped, self-scrolling) |
| After a turn | Stops at the bottom; you scroll back yourself | Glides back to the message that started the turn |
| Finding folded content | Expand it again | `hidden=until-found`, so Ctrl+F still hits it |
| Reading a past turn | Scroll up to find its prompt | A quick navigation stays fixed at the top |

## What it looks like once installed

- **You can watch it think.** The newest thinking window of the running turn opens automatically (height configurable); older ones fold back into a one-line summary after a grace period. Superseded windows and past turns no longer fight for the scroll position. When a thinking window pops open it no longer drops or bounces off the bottom, and the window itself sticks to the bottom showing the newest content; its one-time expand uses the same single-row expand motion as tool bodies, while streaming growth stays independent.
- **New rows enter with motion.** While following at the bottom, newly appearing transcript rows (including second-level rows inside a thinking window) slide in from the right and fade in, several at once; their start rhythm and placeholder growth are capped by the current bottom-follow scroll speed, so a burst of rows cannot inflate the page instantly. The "Row enter motion duration" setting defaults to 0.5 s (0–3 s); 0 turns off only the slide/fade, keeping the start delay and placeholder growth that prevent the follow from losing the bottom.
- **Folding keeps a rhythm and does not flash.** Collapsing runs bottom-up, 3 rows per group with a 70 ms stagger; expanding runs top-down, 3 rows per group. Cross-turn batches (page load, session switch) complete instantly; even a very long single turn advances group by group (only a single turn over 84 rows takes the instant guard rail).
- **Answer longer than a screen.** Pick **Stop and read** in the top setting ("When the answer fills the screen"): while the answer streams, scrolling stops automatically once its top reaches the top of the page, leaving you at the answer's start to read it directly. The default is still **Settle on the prompt**.
- **Settle on the prompt.** When a turn finishes, the view glides back to **the message that started it** — or, when "Keep LLM questions unfolded" is on and the turn contains an `ask_user_question` card, to the turn's **last question card**, auto-expanded (that is what needs your answer). Skipped if you scrolled away yourself. For 2 seconds after arrival it also corrects late layout shifts from images or code blocks.
- **A quick navigation at the top.** The prompt of the turn you are reading sits in a bar fixed at the top of the conversation, one line with an ellipsis; it steps aside while the real row is on screen, and clicking it glides back to that message.
- **Steady follow.** The bottom follow advances per frame; scrolling up stops it, and a "back to bottom" button appears once you are away. While following at the bottom, scrolling up with the wheel or a page-up key no longer pulls you back before the scroll movement has landed; stopping within 25 px of the bottom resumes following with the official tolerance. Scrolling inside a thinking window or a tool body no longer stops the follow by mistake. Sending a reply, or a new "request received" message, no longer interrupts the bottom follow; the streaming output that follows keeps tracking smoothly to the bottom, and inserting such a row while at the bottom no longer jitters or bounces. Pressing the middle mouse button hands scrolling over at once (Windows auto-scroll) — it stays wherever you stop it; if nothing moved, a wheel event or back-to-bottom resumes the follow. The same goes for touch and dragging the scrollbar.
- **Search is handled too.** Folded content is still findable with Ctrl+F; while searching the plugin releases the scroll and does not pin to the bottom, and returning to the window tail or pressing back-to-bottom resumes the follow.
- **Window sparks / forging.** Sparks along the bottom edge of the thinking window get brighter and denser with scroll speed; while the answer streams, each new chunk throws a spray of sparks from the writing head. Colour, density, speed and lifetime are configurable, and turning them off means they never run.

![A folded conversation: process rows collapsed into a summary, interleaved prose kept](https://github.com/rezon-aki/dsh-streamfold/blob/main/screenshots/01-fold.png?raw=true)

![A running thinking window with sparks along its bottom edge](https://github.com/rezon-aki/dsh-streamfold/blob/main/screenshots/02-sparks.png?raw=true)

## Install

**Option 1: the DSH plugin panel (recommended)** — sidebar → **Plugins** → **Add plugin**, paste the line below, then hit “Enable now”:

```
dsh-streamfold
```

> The panel installs this version (npm `latest` is this release, with provenance). Option 2 is for tracking the repository's latest code.

**Option 2: the command line** (three forms):

```bash
dsh plugin --profile web add dsh-streamfold                     # npm package (recommended)
dsh plugin --profile web add github:rezon-aki/dsh-streamfold    # track the repository
dsh plugin --profile web add https://github.com/rezon-aki/dsh-streamfold
```

Restart the profile, then **refresh the browser page** (client code is injected at page load).

Compatibility (`engines.dsh` in `package.json` gates the DSH host; `dsh.compatibility.dsh` is what the panel and the market read — the three ranges must match, and `test/contract.mjs` asserts equality):

| Plugin version | Supported DSH |
| --- | --- |
| 0.7.9+ (this release) | `>=0.2.1-rc.1 <0.4.0`; **0.3.0-rc.2**: local host version gate passes + loader active + 0.3.0-rc.2 source DOM contract markers present; **2026-12-17 adapt030 adapts the three structural drifts** (settings slot dual-slot coordinator, `inherited-history` stays unfolded, bash DisclosureRow verified by probes + real clicks) and was verified on this machine on 0.3.0-rc.2 with an isolated shadow profile and Chrome 159 (R1 settings page / R2 fork / R3 bash clicks; see HANDOFF round 30; 0.2.x full host not re-verified on a real machine); **adapt031** fixes the stylesheet not being re-injected after switching to an official mode and back to fold (no refresh needed; round 31); **2026-12-17 foldtoggle**: the settings page now uses a standalone "Streaming fold switch"; it no longer draws its own five-mode row and no longer hides/marks the official four-mode row or the "when to collapse" row (re-verified on 0.3.0-rc.2 with an isolated shadow profile + Chrome 159, HANDOFF round 32); **foldtoggle follow-up (persistent settings UI styles) / style alignment (public Switch / official metrics) not re-verified on a real device** (HANDOFF round 33); **0.2.2-rc.2** contract-level verified (local host load + 50/50 old release baseline); **0.7.19** release baseline accept **23/23** (`lib/client.js` 262,023 B / 3,975 lines / sha256 `31a14535…`, 121 B left; wheel-rearm acceptance **23/23**); 0.2.1-rc.2 / 0.2.1-rc.4 / 0.2.2-rc.2 / 0.3.0-rc.2 listed as compatible (0.2.0-rc.2 belongs to the 0.7.0–0.7.8 row; 0.7.9+ no longer lists it); the `<0.4.0` upper bound also admits 0.3.0 final / 0.3.x / 0.4.0 prereleases under `includePrerelease` (untested); npm latest is already 0.3.0-rc.3, not listed (not tested on this machine) |
| 0.7.0 – 0.7.8 | `>=0.2.0-rc.2` (no upper bound; 0.7.3 verified on 0.2.0-rc.2) |
| 0.6.x | **never released**: no 0.6 tag on git and no 0.6.x on npm, so there is no compatibility data |
| 0.5.0 | the 0.1.7 series |
| 0.4.x | 0.1.5 and earlier |

The official transcript modes are owned by the `configForms` service; Node >= 20.

Uninstall: remove it in the plugin panel, or

```bash
dsh plugin --profile web remove dsh-streamfold
```

Restart the profile and the official behaviour is back.

## Usage

Settings → General (**通用设置**): the official **工作步骤展示** (Work details) four-mode row (Compact / Standard / Detailed / Verbose) and the **工作步骤收起时机** (when to collapse) row stay exactly as they are — always visible and operable. The plugin adds one row in the same settings group, **流式折叠开关** (streaming fold switch; a toggle with `role=switch`, description verbatim “开启后工作步骤展示由流式折叠插件接管”):

| Switch | Behaviour |
| --- | --- |
| On (default) | This plugin takes over: one window for the running turn, everything else folds into one summary; the official mode parks on **Verbose** (the official side neither folds nor groups anything, avoiding double folding) |
| Off | The official mode applies: the plugin lets go (no folding, injected styles removed) and the official mode stays at its current value (it does not write back the mode from before the switch) |

- Choosing another official **工作步骤展示** mode (Compact / Standard / Detailed) while the switch is on **turns the switch off automatically** and the chosen official mode takes effect — no pull-back loop.
- After switching off, the official mode stays at its current value (usually Verbose, the value it had while taken over); pick another mode in the official row if you want one. The same applies after uninstalling.

Dedicated settings page: Settings → **流式折叠** (the settings UI is currently Chinese only; every switch below lives there and applies immediately).

While running, only the newest thinking window opens automatically; **windows you opened yourself are never auto-collapsed**, and a superseded window folds back into a one-line summary after the "superseded grace" (2 s by default). Scrolling up stops the follow, and a "back to bottom" button appears once you are away (the same button serves the thinking windows and the main view).

## Safety

- **Client-side presentation only**: it reads the conversation DOM, makes no network requests, touches no credentials and never modifies DSH source.
- **The host half writes nothing**: no file I/O, no routes, no exported Config; settings live in browser localStorage only (key `dsh-streamfold`, scoped to the page origin).
- **Official mode changes are reversible**: turning the streaming fold switch on writes the official `ui-chat` `transcriptView` to Verbose (avoiding double folding); turning it off or picking an official mode lets go without writing the official current value; **the plugin never hides, marks, or rewrites official options or labels**; uninstalling leaves the official mode at its current value (usually Verbose — change it in the official settings if needed).
- **Clean uninstall**: the settings row, window markers, back-to-bottom button and injected styles are all removed, with no leftover inline `max-height` or hidden attributes.

## Settings (23 items)

| Setting | Key | Default | Range | Meaning |
| --- | --- | --- | --- | --- |
| When the answer fills the screen | `settleToPrompt` | Settle on the prompt | Settle on the prompt / Stop and read | **Settle on the prompt** — keep following to the bottom, then glide back to your prompt after the turn (skipped if you scrolled away yourself); **Stop and read** — while the answer streams, scrolling stops automatically once its top reaches the top of the page, leaving you at the answer's start to read it directly |
| Streaming fold switch | `mode` | on | on (`fold`) / off (`native`, official mode applies) | On: this plugin takes over and the official mode parks on Verbose, avoiding double folding; off: the official mode applies and the plugin does not rewrite the current official mode |
| Fold history turns | `foldHistory` | on | toggle | Off: do not fold past turns on page load (only while a turn runs) |
| Keep interleaved prose | `keepInterleavedText` | on | toggle | Keep prose rows while folding and separate them from the final answer with a rule (no capped window) |
| Keep LLM questions unfolded | `keepUserQuestions` | on | toggle | The `ask_user_question` card and its reply node never fold, and "Settle on the prompt" lands on the last question card instead; off folds them with everything else |
| Follow speed cap | `followMaxSpeed` | 240 | 60–2000 px/s | Cap on our own catch-up speed; lower is softer and lags more on fast output. Content growth is not capped |
| Follow acceleration cap | `followMaxAccel` | 10000 | 2000–120000 px/s² | Cap on speed change; lower is softer at start/stop, higher is more responsive |
| Window height | `windowHeight` | 360 | 80–1200 px | Max height of a thinking / interleaved-prose window |
| Auto-expand thinking while running | `autoExpandReasoning` | on | toggle | Only the newest block of the running turn; superseded windows fold after the grace period |
| Superseded grace | `supersedeDelay` | 2 | 0–60 s | How long an older window waits before folding into a summary line (decimals allowed) |
| Auto-expand tools while running | `autoExpandTools` | off | toggle | Expand the newest tool card using the official card's own disclosure/scroll |
| Return to tail on new message | `returnToTail` | on | toggle | While stopped mid-transcript, sending a new message glides back to the bottom; off keeps the view where it is until you scroll to the bottom or press back-to-bottom |
| Smoothing factor | `smoothGrow` | 0.15 | 0.05–0.9 | Share of the remaining gap consumed per frame |
| Show "back to bottom" | `showJumpButton` | on | toggle | Shown when away from the bottom (hidden for follow lag, to avoid flicker) |
| Pin the prompt | `pinPrompt` | on | toggle | Keep a quick navigation fixed at the top showing the prompt of the turn you are reading: one line with ellipsis, steps aside while the real row is in view, click to glide back |
| Animated transitions | `animations` | on | toggle | Off makes folding / expanding / jumping instant |
| Row enter motion duration | `enterDuration` | 0.5 | 0–3 s | Duration of a new row's slide/fade-in; 0 turns off only the slide/fade, still keeping the start delay and speed-capped placeholder growth |
| Window sparks | `sparks` | on | toggle | Sparks along the bottom edge of the running thinking window (off = no canvas, no frames) |
| Spark colour | `sparkColor` | `#4fa8ff` | colour | Spark colour; the core is brightened towards white heat |
| Forging sparks | `forgeSparks` | on | toggle | Sparks thrown from the writing head while the answer streams; nothing new written, no hammer |
| Forging spark speed | `forgeSpeed` | 1 | 0.2–4 × | Drift speed multiplier |
| Forging spark life | `forgeLife` | 1.3 | 0.2–5 s | How long one spark lives (±30% random) |
| Spark density | `sparkDensity` | 1 | 0.2–3 × | Spark count multiplier, shared by both spark kinds |

Settings live in browser localStorage, scoped to the DSH page origin.

## Diagnostics

Browser console (`__dshStreamfold` is the control surface; the product carries no logging, probes, test contracts, or frame sampling — troubleshoot with browser performance tools or `dsh-streamfold-dev`):

```js
__dshStreamfold.state()          // current settings + official "Work details" snapshot
__dshStreamfold.set({ smoothGrow: 0.1, supersedeDelay: 3 })
__dshStreamfold.scan()           // rescan the current DOM immediately (settings unchanged)
__dshStreamfold.get()            // motion snapshot (writer / goal / position / counters; diagnostics)
__dshStreamfold.dispose()        // tear down the controller and every injected style/visual/listener (idempotent; slots are reclaimed with the host, refresh restores native)
```

When reporting an issue, attach your DSH version and the `__dshStreamfold.state()` output.

## Development and verification

- Hand-written, no build: `lib/client.js` (browser half, wrapped in `window.__ModuleLoader__`) and `lib/index.js` (host half, 12 lines).
- The client module exports only `apply` / `inject` / `defaults` (`defaults` is a metadata copy of `DEFAULTS`, not a runtime entry; the runtime surface is `__dshStreamfold`).
- After editing `lib/*.js`, reload the plugin and **refresh the page**.
- Row anchors prefer official semantic attributes: `[data-chat-flow]`, `[data-chat-flow-kind]`, `[data-chat-turn]`, `[data-disclosure-row][aria-expanded]`, `[data-variant=think]`, `[data-tool]`, `[data-sample=bash]`, `[class*=_thinkBody]`, `[class*=_bodyWrap]`, `[data-context-injection-body]`; a few stable official class fragments (`_thinkBody` / `_bodyWrap` / `_bodyScroll`, without module hashes) serve as fallback.
- Tests: `npm test` (`test/spark.mjs` 27 assertions + `test/contract.mjs` + `test/client-apply.mjs`), currently EXIT=0.
- Verification: `npm run verify` runs the in-repo accept gate (`test/gates/accept.mjs`, currently 23 suites, shipped with the repo but not in the npm package; exit 0 green / 1 red / 2 usage error; layout described in the accept.mjs header and the probe files). Performance/count probes and frozen baseline fixtures are archived locally under `.scratch/verify/{removed-probes,fixtures-archive}/` (not in verify). `test/` is not in the npm package, so `npm test` / `npm run verify` only run inside a checkout.

## Release

The npm package and the GitHub Release are published from the same source: push a `v*` tag, create the Release, and `.github/workflows/publish-npm.yml` runs on `release: published` — `npm test` → `npm publish` (OIDC Trusted Publishing) → `npm pack` → `gh release upload`. **From 0.7.16 on**, the Release carries two assets: the `npm pack` output `dsh-streamfold-<version>.tgz` (identical in content to the package on npm, for offline installs) and a stable-name copy `dsh-streamfold.tgz` (which backs `releases/latest/download/dsh-streamfold.tgz`, the stable link external directories use); a manual `workflow_dispatch` run has no tag, so it neither packs nor uploads one.

## License

MIT
