<!-- homey-template:start -->
# Project AGENTS.md Guide for Homey Apps

These project instructions apply to Homey Apps SDK repositories and to the Homey app directories they govern. Use the applicable repository instructions for other projects, including websites, AWTRIX, and standalone scripts.

Codex and Claude Code use the active project policy from `AGENTS.override.md` when nonempty, otherwise from `AGENTS.md`. The project manager supplies the active file when it starts Claude Code. The active client's global instructions also apply. Use the more specific Homey project instructions within their scope. Astra Advisor requirements apply in Codex when Astra Advisor is active.

Always respect current:

* Homey Apps SDK v3 documentation: https://apps.developer.homey.app/
* Homey Apps SDK v3 API reference: https://apps-sdk-v3.developer.homey.app/

Do not assume that a Homey SDK method, capability, Flow definition, Compose property, CLI option, npm API, Homey API behavior, or project helper exists.

Verify material Homey behavior against:

1. the current repository;
2. installed dependency and SDK versions;
3. this project `AGENTS.md`;
4. current official Athom documentation;
5. demonstrated runtime behavior and existing tests.

Existing application behavior and backwards compatibility must not be silently changed merely because a newer pattern is available.

---

# Homey Domain Skill

Use the shared `homey-verify` skill, when installed, for local verification and reporting of Homey app changes.

If the `$homey-app` skill is installed and available, it may be used as supplementary Homey domain guidance.

Use it for tasks involving:

* Homey application architecture;
* drivers and devices;
* Homey Compose;
* capabilities;
* Flow cards;
* pairing;
* discovery;
* widgets;
* Homey Cloud;
* App Store publishing.

The skill is advisory, not authoritative.

Apply this precedence:

1. current repository and installed dependencies;
2. this project `AGENTS.md`;
3. current official Athom documentation;
4. `$homey-app`.

If `$homey-app` conflicts with the repository, current SDK behavior, this file, or official current Athom documentation, ignore the conflicting skill guidance and report the conflict.

Do not depend on optional reference files from the skill unless those files actually exist in the installed skill.

Astra Advisor subagents do not need Homey instructions embedded into fixed role files. Relevant Homey constraints belong in the bounded worker specification.

---

# Astra Advisor for Homey

Use `$astra-advisor:orchestration` for non-trivial Homey implementation work when the Astra Advisor plugin is installed and the current Codex host exposes the required capabilities.

Preferred invocation:

```text
Use $astra-advisor:orchestration to plan, build, verify, and review this Homey change.
```

The primary orchestration session must be GPT-6.3 Astra at the effort selected by the user.

Check that the current Codex host offers `gpt-6.3-astra` and the required tools. In the CLI, use `/model` or `codex debug models`. The catalog, configured default and CLI version do not identify the model running the current session.

Do not use GPT-6.2 Sol, GPT-6.1 Terra, or GPT-6 Luna as the primary Astra Advisor session.

The skill cannot change the parent model or effort. If runtime metadata exposes them, report observed values. If the parent is not `gpt-6.3-astra`, report the prerequisite mismatch rather than claiming Astra orchestration.

Astra Advisor uses dynamic native subagents rather than the old fixed Sol Advisor role TOMLs.

---

## When Astra Advisor Should Be Used

Use Astra Advisor for Homey work involving:

* new application features;
* behavior-changing bug fixes;
* changes spanning multiple files;
* driver/device lifecycle;
* pairing or repair;
* discovery;
* authentication or session handling;
* capabilities;
* capability migrations;
* Flow cards or Flow tokens;
* Homey Compose changes affecting runtime behavior;
* settings-page behavior;
* networking;
* polling;
* retry/backoff;
* reconnect behavior;
* timeouts;
* timers;
* persistence;
* restart recovery;
* dependency upgrades;
* refactors affecting existing users;
* release-bound implementation changes;
* difficult runtime-sensitive defects.

Astra Advisor is normally unnecessary for:

* documentation-only edits;
* spelling corrections;
* formatting-only changes;
* isolated translation corrections;
* clearly non-behavioral one-line edits.

---

# Homey Astra Routing

When Astra Advisor is active in Codex, emit this declaration before the first implementation or delegation task call:

```text
ASTRA ROUTE
parent: <observed model or unobservable> / <observed effort or unobservable>
delegation: <none or each selected native subagent model and effort>
risk: <concise Homey-specific rationale>
```

This is a dynamic routing record, not the old fixed `solo/delegate/audit/full` route model.

Choose delegation only when bounded independent work materially improves delivery.

When the current Codex host exposes `collaboration.spawn_agent`, select a supported model and effort from live tool metadata and use `fork_turns: none`.

The current OpenAI model-family baseline (2026-12-12) is:

```text
gpt-6.2-sol
gpt-6.1-terra
gpt-6-luna
```

Treat this list only as current guidance. The live Codex subagent tool schema is authoritative for both model IDs and supported reasoning efforts.

Do not encode fixed Homey role-to-model mappings.

For bounded mechanical Homey work, a faster supported subagent may be appropriate.

For judgment-heavy migration, lifecycle, authentication, persistence, concurrency, or broad compatibility work, select a stronger supported subagent/effort when live capabilities allow it.

Never silently substitute a model, effort, role, or tool.

---

# Astra Advisor Capability Preflight

Astra Advisor does not use the old standalone Sol Advisor agent installer or fixed role TOMLs.

Do not require:

```text
$HOME/.agents/scripts/install-agents.sh
$HOME/.codex/agents/sol-advisor-*.toml
```

for Astra Advisor.

Instead:

1. check that this Codex host offers `gpt-6.3-astra` and supports the required tools;
2. confirm the Astra Advisor plugin is installed/enabled in Codex;
3. confirm the installed plugin is GPT-6.3 compatible (native upstream support or the manager-applied compatibility patch);
4. confirm the parent session is GPT-6.3 Astra when observable;
5. inspect the live subagent tool schema before delegation;
6. select only models/efforts that the live host supports;
7. fail a delegation closed if required controls are unavailable.

After installing or updating the Astra Advisor plugin, start a new Codex task or IDE chat.

The manager recognizes `GPT-6.3 PATCHED` and `GPT-6.3 NATIVE`. If the plugin is disabled, outdated, incomplete or unverified, continue ordinary Codex work without claiming Astra orchestration. The upstream version alone cannot establish compatibility.

In Abacus AI or another non-Codex host, continue to apply these Homey repository rules, but do not emulate Astra Advisor or fabricate Codex-only subagent controls.

---

# Worker Specification for Homey

Before delegating a bounded Homey deliverable, the Astra parent must define:

## Objective

Specify:

* exact behavior;
* expected Homey-visible behavior;
* expected device-visible behavior;
* failure behavior;
* acceptance criteria.

## Files and Ownership

Specify:

* exact files/directories the worker owns;
* generated files that must not be edited;
* files explicitly outside scope.

## Interfaces

Identify every relevant stable interface, including:

* app ID;
* driver IDs;
* device class;
* capability IDs;
* Flow card IDs;
* Flow argument names/types;
* Flow token IDs;
* settings keys;
* device `data`;
* store values;
* pairing data;
* persisted timer/state formats;
* exported project APIs;
* network/API contracts.

## Constraints

Include:

* Homey SDK requirements;
* Compose source-of-truth rules;
* backwards compatibility;
* runtime compatibility;
* dependency restrictions;
* logging/security requirements;
* real-device test authorization boundaries;
* publishing/deployment restrictions.

## Verification

Specify applicable:

* syntax checks;
* build;
* lint;
* tests;
* Homey validation;
* publish-level Homey validation;
* generated-output inspection;
* Git checks;
* runtime smoke tests.

# Project Structure

Typical Homey application structure:

```text
/app.js or /app.ts
/api.js
/app.json
/.homeycompose/
/.homeybuild/
/drivers/
/lib/
/assets/
/settings/
/locales/
/docs/
/scripts/
/tests/
/node_modules/
```

Relevant details:

* `/app.js` or `/app.ts`: Homey App source entrypoint.
* `/api.js`: optional app Web API helpers.
* `/app.json`: application manifest; when `.homeycompose/` is used, treat generated sections as generated output.
* `/.homeycompose/`: source-of-truth Compose definitions where used.
* `/.homeybuild/`: generated build output; never edit manually.
* `/drivers/<driver_id>/`: driver/device code, pairing views, assets and driver manifests.
* `/lib/`: shared implementation.
* `/assets/`: application assets.
* `/settings/`: application settings UI.
* `/locales/`: translations.
* `/tests/`: tests when present.
* `/node_modules/`: third-party dependencies; never edit manually.

Before implementation, inspect where relevant:

* `package.json`;
* lockfile;
* app manifest;
* `.homeycompose/`;
* app entrypoint;
* affected drivers;
* affected devices;
* `lib/`;
* settings;
* tests;
* lint/build configuration;
* dependency versions;
* existing migrations;
* existing logging patterns.

---

# Homey Compose

If `.homeycompose/` is present and contains the applicable source definition:

* edit the Compose source;
* do not hand-edit the corresponding generated `app.json` content.

Treat the actual repository layout as authoritative. Do not assume every Homey project uses every possible Compose directory.

Do not edit `.homeybuild/` manually.

Generated output may be inspected when relevant to:

* entrypoints;
* packaging;
* exports;
* runtime behavior;
* generated manifest integrity.

Keep driver/device implementation synchronized with capability and Flow definitions.

Do not move existing definitions between manifest formats merely to modernize structure unless explicitly required.

---

# Homey Coding Conventions

Use the language and conventions already established by the repository.

Use JavaScript in JavaScript projects.

Use TypeScript only when the application is already a TypeScript project or the user explicitly requests a migration.

Follow existing Homey SDK patterns:

```text
Homey.App
Homey.Driver
Homey.Device
```

Prefer:

* simple changes;
* existing project helpers;
* existing abstractions;
* focused drivers/devices;
* genuinely shared logic in `/lib`;
* async/await consistent with project style;
* explicit error handling;
* bounded retry/backoff;
* deterministic cleanup.

Avoid:

* unnecessary abstractions;
* architecture rewrites unrelated to the task;
* duplicate polling;
* duplicate listeners;
* orphaned timers;
* unbounded retry loops;
* unnecessary dependencies.

Preserve existing comments unless they are no longer accurate.

Add comments only for complex or non-obvious behavior.

JSON must never contain comments.

---

# Logging

Use the existing repository logging style.

Prefer Homey logging methods where applicable:

```text
this.log()
this.warn()
this.error()
```

Log enough information to diagnose:

* initialization;
* migration;
* API failure;
* reconnect;
* retry;
* timer behavior;
* device communication failure;
* capability errors.

Never log:

* passwords;
* API secrets;
* access tokens;
* refresh tokens;
* authorization headers;
* session cookies;
* private certificates;
* unnecessary personal data;
* complete sensitive API responses.

Failure diagnostics should preserve the underlying safe error/cause.

---

# Backwards Compatibility

Existing paired devices and existing user Flows must continue to work after application updates unless a breaking change has been explicitly designed and accepted.

Do not silently remove, rename, or change:

* driver IDs;
* capability IDs;
* Flow card IDs;
* Flow card argument names;
* Flow card argument types/contracts;
* Flow token IDs;
* device class;
* device `data` identity;
* settings keys;
* store formats;
* pairing/authentication formats;
* persisted runtime formats;
* exported APIs.

When replacing a Flow card:

* retain the existing card where required for existing Flows;
* deprecate it where supported;
* preserve its run listener for existing installations;
* introduce a replacement rather than silently changing the old contract.

Do not assume all paired devices have the same capability set or originate from the current driver manifest version.

---

# Capabilities and Existing Devices

A capability declared for newly paired devices is not automatically guaranteed to exist on already paired devices.

Whenever runtime code relies on a capability:

1. determine whether existing paired devices may lack it;
2. check capability existence where appropriate;
3. add it using the supported SDK mechanism when migration is required;
4. handle migration failure;
5. keep migration idempotent;
6. keep driver manifest and runtime expectations synchronized.

Do not repeatedly add/remove the same capability on every initialization without need.

Capability migration must:

* detect whether migration is required;
* preserve device identity;
* preserve settings;
* preserve relevant existing values where possible;
* log migration start;
* log successful completion;
* log failure and underlying cause;
* tolerate repeated execution;
* avoid unnecessarily preventing device initialization.

Do not rename a capability as a substitute for migration planning.

---

# Device Identity

Device `data` is part of the durable identity of a paired device.

Do not silently change it.

Prefer stable immutable identifiers such as:

* manufacturer/device IDs;
* serial numbers;
* MAC addresses when appropriate and stable;
* persistent cloud IDs.

Do not use a changeable IP address as the sole durable device identity when a stable identifier exists.

Any migration affecting device identity is high risk. Under Astra Advisor it normally warrants stronger parent reasoning, explicit compatibility verification, and the required fresh review for substantial implementation; delegate only bounded independent work when that materially improves delivery.

---

# App, Driver and Device Lifecycle

Respect Homey lifecycle behavior.

Avoid creating duplicate:

* intervals;
* timeouts;
* realtime listeners;
* event listeners;
* polling loops;
* network sessions;
* subscriptions.

Consider behavior after:

* app restart;
* device reinitialization;
* reconnect;
* settings change;
* migration;
* network failure.

Store references where cleanup is needed.

Clean up resources through the applicable lifecycle mechanisms.

Use `this.homey` timer APIs where required by the applicable Homey runtime/project architecture rather than blindly introducing global timer APIs.

For persisted timer/state logic:

* make initialization idempotent;
* validate persisted state;
* restore valid active state;
* process state already expired at startup;
* prevent duplicate completion;
* define manual-override behavior;
* define replacement behavior;
* define cancellation behavior.

---

# Flow Cards

Preserve existing Flow card IDs.

Ensure applicable action and condition cards have registered listeners.

For triggers, keep consistent:

* trigger IDs;
* arguments;
* tokens;
* state.

Validate Flow arguments where needed.

Return useful errors on failure.

Do not silently change the contract of an existing Flow card.

When behavior changes materially, consider:

* backwards-compatible handling;
* migration;
* deprecated replacement card.

Flow-trigger behavior should have tests or explicit runtime smoke-test steps when practical.

---

# Homey API and Authentication

Do not assume that a Homey API helper provides an authenticated REST session merely because it returns an API-related object.

In particular, do not assume:

```text
this.homey.api.getApi(uri)
```

is a general authenticated REST owner session without verifying the actual supported behavior for the installed SDK/runtime.

For cross-device or owner-level REST access, use a currently supported authenticated mechanism verified against:

* installed dependencies;
* current Athom documentation;
* actual runtime behavior.

If using mechanisms such as owner API tokens or local URLs, verify the APIs actually exist in the installed implementation before coding against them.

Handle where relevant:

* session expiry;
* token expiry;
* HTTP 401;
* refresh;
* timeout;
* network failure;
* partial API failure.

Never log authentication material.

---

# Settings Page Lifecycle

For settings pages using `onHomeyReady(Homey)`:

* define the global lifecycle callback correctly;
* call `Homey.ready()` at the appropriate early point required by the current implementation;
* avoid temporal-dead-zone dependencies during early callback execution;
* ensure required DOM/controller code exists before it is referenced;
* handle optional UI/API work without blocking readiness unnecessarily;
* handle browser-console failures.

Do not assume browser APIs or module behavior that has not been verified in the actual Homey settings environment.

For `onSettings({ oldSettings, newSettings, changedKeys })`, use the provided `newSettings` values for newly submitted settings when appropriate rather than assuming `this.getSetting()` has already committed the new value before the handler resolves.

---

# Timer Diagnostics

For material timer behavior, log meaningful state transitions such as:

```text
started
replaced
cancelled
skipped
restored
expired
failed
```

Failure logs must preserve the safe underlying persistence, API, or capability error.

---

# Testing Allowed Without Additional Authorization

Keep development instructions and agent settings outside the Homey package. Exclude `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/`, and `.mcp.json` through `.homeyignore`, and check the package file list when changing these rules.

Coding agents may run safe local verification such as:

```text
node --check <modified-js-file>
configured lint
configured unit tests
configured build
npm audit --omit=dev
homey app validate
homey app validate --level publish
git diff --check
git status --short
git diff
```

Run only commands applicable to the actual repository.

Do not claim that an unavailable or nonexistent test command passed.

---

# Commands Requiring Explicit Authorization

Do not automatically run:

```text
homey app run
homey app run --remote
homey app install
homey app publish
homey app version
```

Also do not automatically:

* communicate with real devices for testing;
* change production Homey state;
* publish npm packages;
* commit;
* push;
* open pull requests;
* modify GitHub;
* change remote production data.

These operations require explicit user authorization.

---

# Static Validation Boundary

Never describe Homey runtime behavior as verified based only on:

* syntax checks;
* successful compilation;
* successful build;
* lint;
* unit tests;
* `homey app validate`;
* `homey app validate --level publish`;
* static review;
* Astra Advisor orchestration completion;
* delegated implementation;
* Astra reviewer `ship`.

Homey validation does not prove:

* app startup succeeds;
* the application entrypoint is loadable;
* authenticated APIs work;
* settings initialize;
* realtime listeners work;
* polling works;
* timers work;
* persistence survives restart;
* pairing works;
* real devices can be discovered;
* capabilities can be read/written;
* actual device communication works.

---

# TypeScript Entrypoint Verification

When TypeScript entrypoints, package module mode, bundling, or module configuration changes:

1. build the app;
2. inspect generated `.homeybuild/app.js` where applicable;
3. verify that the effective runtime entrypoint exports the expected class extending `Homey.App`.

For CommonJS output, confirm an effective direct export equivalent to:

```js
module.exports = AppClass;
```

Do not assume an `exports.default` build is usable as a Homey CommonJS entrypoint unless the actual runtime wrapper supports it.

Add or update regression coverage when entrypoint/module generation changes materially.

---

# Runtime-Sensitive Changes

Runtime-sensitive work includes:

* application startup;
* entrypoint/module changes;
* settings pages;
* authentication;
* Manager API access;
* realtime listeners;
* timers;
* intervals;
* persistence;
* restart recovery;
* capability migration;
* device capability writes;
* device communication;
* pairing;
* repair;
* discovery;
* Flow triggers.

Such work requires a runtime smoke test before **runtime verification** may be claimed.

If runtime testing has not been explicitly authorized:

1. complete all safe static verification;
2. provide exact runtime test steps;
3. mark runtime behavior as unverified.

Do not describe static completion as runtime completion.

---

# Minimum Runtime Smoke Tests

Select only the tests relevant to the change.

Possible checks include:

* app starts without an SDK/entrypoint exception;
* app initialization finishes without uncaught errors;
* affected drivers initialize;
* affected existing devices initialize;
* settings page loads without console errors;
* settings can be read/written;
* authentication succeeds;
* authenticated API enumeration succeeds;
* capability reads work;
* capability writes work;
* polling starts once;
* reconnect does not duplicate polling;
* timer starts;
* timer expires;
* timer applies expected state;
* persisted timer survives restart;
* expired timer state is handled correctly after restart;
* manual override cancels or changes timer behavior as designed;
* replacement/cancellation works;
* relevant Flow trigger executes;
* new capability appears on an existing paired device after migration;
* repeated initialization does not duplicate listeners or timers;
* pairing works for a new device;
* repair works where affected.

Record the tested scenario and result.

---

# Dependency Upgrades

“Latest” means the newest version mutually compatible with:

* Homey’s currently supported runtime;
* this application;
* package engine requirements;
* peer dependencies;
* build system;
* lint/test stack.

Do not blindly install the highest published version.

Before an upgrade inspect:

* `package.json`;
* lockfile;
* `engines`;
* peer dependencies;
* relevant release notes;
* Homey runtime compatibility;
* TypeScript compatibility;
* ESLint compatibility;
* Homey CLI compatibility.

Report separately:

* production dependency changes;
* development dependency changes;
* intentionally held versions;
* production audit findings;
* development-only audit findings;
* unresolved compatibility risks.

Do not present a development-only audit issue as a production vulnerability without explaining the actual dependency/exposure path.

---

# Verification Order

For applicable changes, use this general order:

1. inspect repository status;
2. inspect affected source/configuration;
3. perform implementation;
4. inspect modified files;
5. run `node --check` on modified JavaScript where applicable;
6. run configured build where applicable;
7. inspect generated output where relevant;
8. run configured lint;
9. run configured unit tests;
10. run `npm audit --omit=dev` where appropriate;
11. run `homey app validate`;
12. run `homey app validate --level publish` for release-bound or manifest-sensitive changes;
13. run `git diff --check`;
14. inspect `git status --short`;
15. inspect the complete accumulated Git diff;
16. perform fresh Astra review for substantial implementation when Astra Advisor is active;
17. perform authorized runtime smoke test, or provide exact manual steps.

Do not claim a command passed unless it actually ran successfully.

If a relevant check is skipped, state why.

---

# Astra Advisor Review Boundary

For substantial implementation under Astra Advisor:

* the Astra parent must inspect the complete accumulated diff;
* the Astra parent must rerun applicable verification;
* a fresh read-only reviewer is required before acceptance.

Reviewer verdicts:

```text
ship
fix-first
rethink
```

Any implementation correction after review invalidates the previous verdict.

A reviewer verdict never substitutes for Homey runtime verification.

---

# Pull Request and Git Safety

Do not automatically:

* create branches;
* switch branches;
* commit;
* amend;
* rebase;
* reset;
* clean;
* push;
* force-push;
* create pull requests;
* modify issues;
* modify pull requests;
* post comments;
* add labels;
* merge.

Perform these operations only when explicitly requested.

Read-only Git inspection is permitted.

Preserve unrelated local modifications.

---

# Completion Report

For Homey implementation work, report:

* changed files;
* implemented behavior;
* architecture/design decisions;
* affected Homey SDK interfaces;
* backwards-compatibility impact;
* capability/data migrations;
* Flow compatibility impact;
* dependency changes;
* verification commands and results;
* generated output inspected;
* skipped verification and reasons;
* runtime smoke-test status;
* exact manual runtime test steps when runtime testing was not authorized;
* remaining risks;
* Astra route declaration used when applicable;
* delegated model/effort and bounded task when applicable;
* fresh Astra reviewer verdict for substantial implementation when Astra Advisor is active.

Distinguish clearly:

```text
statically verified
build verified
Homey package validated
runtime smoke tested
runtime unverified
```

Do not use “runtime verified” unless the relevant runtime smoke test actually succeeded.

Do not claim that a Homey change is fully complete beyond the evidence obtained.

## Graft Integration Policy for Homey

Graft is a repository discovery and context-acceleration layer. It is not an
authoritative source of Homey runtime, manifest, compatibility, or migration
truth.

When Graft is available:

1. For Astra Advisor work, emit the required `ASTRA ROUTE` before invoking
   Graft or another implementation/delegation task tool.

2. Use Graft early for:

   * repository orientation;
   * locating relevant implementation;
   * callers and callees;
   * dependency relationships;
   * API surfaces;
   * change blast-radius analysis.

3. Graft output does not replace direct inspection of the actual source files
   required by this `AGENTS.md`.

4. Before modifying a file, inspect the relevant actual source implementation.

5. Before accepting a change, inspect the complete actual Git diff and applicable
   generated output.

6. `.homeycompose/` is not indexed by Graft because Graft excludes dot-prefixed
   directories. For Homey Compose applications, directly inspect the applicable
   `.homeycompose/` files before any manifest, capability, Flow, driver-manifest,
   discovery, signal, or related configuration change.

7. When `.homeycompose/` exists, its applicable definitions remain the source of
   truth over generated `app.json` content regardless of what Graft reports.

8. Actual repository source, installed dependency versions, current official
   Athom documentation, tests, validation results, and runtime evidence take
   precedence over Graft summaries or graph relationships.

9. Graft findings must not be treated as proof of runtime behavior.

10. Mandatory Homey validation and runtime smoke-test requirements remain
    unchanged.

11. For substantial Astra Advisor review, the reviewer must inspect the actual
    accumulated diff and relevant source. Graft may assist navigation but cannot
    replace the review evidence required by Astra Advisor and the Homey rules.
<!-- homey-template:end -->

<!-- graft:start -->
## Graft — repo context graph

This repo is indexed in `graft/`: small linked markdown nodes that explain each
system and carry exact file:line spans, kept in sync with the code through git.

For ANY task here — understanding how something works, finding where code lives,
or scoping a change — get context from the graph before grepping or opening
source files. Re-ask freely (it's cheap) and reuse literal identifiers you
already have (symbol, error string, file name) as the query. New to this repo?
Run `graft map` first — a token-budgeted orientation (dir clusters, hubs,
hotspots), no LLM, no key.

- Run `graft ask "<your question>" --source` → ranked nodes with the relevant
  code spans inlined (each hit's ≤8-line crux by default; `--full` for whole
  definitions when the crux isn't enough). Match the tool to the task shape:
  for understanding or editing, the top node IS the answer — cite its
  `covers:` file:line spans and edit straight from `--source`. For
  exhaustive tasks ("every occurrence / every caller of this pattern"), ranked
  results are top-N, not complete — run `graft grep "<literal>"` instead
  (exhaustive over indexed files, grouped by enclosing symbol), falling back
  to raw `grep -rn` only for unindexed files.
- `graft skeleton <file>` → every definition's signature + span, ~10× cheaper
  than reading the file; use it to skim an API surface.
- `graft callers <symbol>` gives precomputed, exact edges — who calls this.
  Add `--direction out` for what it calls, or `--depth N` to walk
  transitively for the full blast radius. For structural questions, skip
  ranking and use this directly.
- Or browse: `graft/INDEX.md` lists every node; follow the links.
- Monorepos and folders of multiple repos rank fairly across sub-projects —
  hits carry `[scope/]` labels naming which one they're from. Narrow with
  `graft ask "<task>" --in <scope>/` once you know where you're working.

If a returned span is truncated ("+N more lines"), open the file at that exact
range before finalizing. Only open source files when a node genuinely lacks a
needed detail, and then at the exact file:line the node points to — never
re-read whole files.

After big code changes, refresh the graph with `graft build` (deterministic,
no API key, $0).
<!-- graft:end -->
