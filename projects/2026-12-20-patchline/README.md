# Patchline

A four-hour-old dependency fix reaches three services. A second request bundles a runtime fix with an unrelated change. Which one should enter review today?

[Try the release desk](https://mekala27-45.github.io/engineering-lab/2026-12-20-patchline/) · [Replay results](results.json) · [Tests](test.mjs)

Run `node cli.mjs demo` here with Node 22.13 or newer. No packages to install. Node may print an experimental SQLite warning. For the interactive version run `python3 -m http.server 8000 --bind 127.0.0.1 --directory demo` and open [the desk](http://127.0.0.1:8000/).

## Try a decision

1. Open **P05**. The proposed parcel update matches a listed fix, has verified source evidence and reaches checkout, invoices and notices. Record a maintainer approval. A second maintainer cannot supply the security vote. Switch to Security and approve. Withdraw the decision to see how the votes change.
2. Inspect **P06**. The unrelated chalk update cannot inherit the exception. The request needs to be split outside the simulator. **P03** stays blocked even though it contains a listed fix, because its source evidence is missing.
3. Choose **P02** and advance 24 hours. It passes the 72-hour threshold. Open **Capacity test** and change the time per review to see when priority stops meeting the target.

## From evidence to a recorded vote

- [Policy](demo/policy.mjs) validates a bounded snapshot, then walks dependency edges from each runtime service. Breadth-first search keeps one shortest path per service, even through cycles and shared libraries. A component with no runtime path stays on the ordinary track. An exact package, installed version and proposed version must match the separate fix list. Missing or future registry times and failed source evidence block both tracks.
- [Review](demo/review.mjs) applies the same state transitions in the browser and CLI. Ordinary updates require one maintainer. Urgent updates skip only the age wait and need both a maintainer and a security reviewer. An author cannot approve. Security can withdraw a pending or approved decision. Withdrawal is terminal.
- [Journal](journal.mjs) uses SQLite to serialize the revision check, replay and event insert in one write transaction. A request ID repeated with identical input returns its recorded revision and the current state. Changed input under the same ID fails. Reopening with a changed snapshot requires a new database. Replaying a short history is cheap here, but serialized writers limit throughput. The browser uses memory only.

## Reproduce the checks

Run `./verify.sh` with Node and Python 3.12. It checks syntax, exercises policy and transaction failures, runs the demo and compares all nine simulation outputs. Chrome tests run at 360 and 1200 pixels on GitHub Actions. Set `PATCHLINE_CHROME` to a Chrome binary if google-chrome is unavailable. The browser check reports a skip on machines without Chrome.

Use a fresh directory to simulate retries with the included snapshot.

```sh
db="$(mktemp -d)/review.sqlite"
node cli.mjs record "$db" P05 maint approve 0 first
node cli.mjs record "$db" P05 maint approve 0 first
node cli.mjs record "$db" P05 security approve 1 second
node cli.mjs history "$db" P05
```

Expect two events and an approved decision at revision 2. For a read-only custom simulation, run `node cli.mjs fixture > sample.json`, change a synthetic release time, then run `node cli.mjs plan sample.json 2026-12-21T10:00:00Z`. Use UTC seconds and numeric version triples. Only the fixed fixture supports recording votes.

## What priority costs

Run `node benchmark.mjs`. The [simulator](demo/sim.mjs) generates 40 queues with fixed seeds 1 through 40. Each starts with 24 requests. Two releases per queue have revoked evidence and two routine updates are cooling. Those 160 requests remain outside the intake cohort. Each policy sees the same 160 urgent fixes and 640 mature routine changes. One slot takes 15 minutes. Each urgent fix consumes two consecutive slots.

| Policy | Urgent done by 2h | Routine done by 2h | Urgent p95 |
| --- | ---: | ---: | ---: |
| Apply cooldown to every release | 0/160 | 320/640 | 4,290 min |
| Allow exceptions in arrival order | 45/160 | 224/640 | 345 min |
| Review urgent fixes first | 160/160 | 0/640 | 120 min |

Urgent first meets the two-hour target at 15 minutes per approval. At 20 minutes it finishes only 120/160 urgent fixes in time. The model assumes all eligible changes pass, no new arrivals and one shared slot. A continuous urgent backlog could starve routine work.

**Acceptance checks.** A mixed request cannot skip the wait. Same-role votes cannot complete an urgent review. Of two competing processes at one revision, only one commits. Exiting after insertion and before commit leaves zero votes. Reopening and retrying 1,000 requests in reverse order leaves exactly 1,000 events. The deterministic tests passed in the cloud workspace.

## Can the review team finish what it starts?

Open **Capacity test**, keep the 15-minute slots and scroll to **Plan a two-hour shift**.
In the handoff example, only a maintainer is available for the first two slots.
Either reviewer can take the third. Only security is available for the next three.
The maintainer takes the last two.

| Schedule | Urgent complete | Routine complete | Urgent still waiting for a second vote |
| --- | ---: | ---: | ---: |
| Greedy, finish a waiting fix first | 2 | 0 | 2 |
| Plan ahead with a minimum of two routine completions | 3 | 2 | 0 |

The difference is the third slot. Starting another fix then uses all three
upcoming security slots. Finishing a fix early leaves security with too little
work and the maintainer with no way to finish late starts.

Try **Both roles all shift**. With eight slots, four urgent fixes use every
vote. Reserving two routine completions lowers the best urgent count to three.
Choose a combination to inspect the actual request IDs. Close a slot or
increase the minimum to see an infeasible target.

The [planner](demo/plan.mjs) uses the first synthetic queue. It tracks counts
of pending security votes, finished urgent requests and finished routine
requests after each slot. Schedules reaching the same counts have identical
remaining choices, so the search keeps one witness for each state. It discards
partial jobs at the deadline, removes dominated completion pairs and chooses
the most urgent completions compatible with the routine minimum. Ties favor
more routine work. The request IDs come from the existing queue in lane order.

Run `node --test plan.test.mjs`. An independent pairing search checks all
4,096 six-slot calendars with four availability choices per slot. Without a
routine minimum, planning completes more urgent requests on 220 calendars.
At equal urgent throughput, it finishes more routine requests on 2,636.
The remaining 1,240 tie on both counts. These are equally enumerated cases,
not estimates of how often shifts occur. The tests also replay proposed votes
through the review rules on all 40 queues.

This bounded study assumes known availability, one shared slot, equal
approval times and a maintainer vote before security. Pauses between votes
are allowed. The separate benchmark above assumes consecutive approvals.
No simulated vote changes the interactive review record.

## Recover after a missed vote

Under **Coverage**, choose **Reserve a security slot** at 15 minutes per vote
with the routine minimum set to two. The first two maintainer votes are
already recorded when security misses slot three. Keeping assignments fixed
leaves one urgent fix unfinished. Moving the two security votes into slots
four and five restores both fixes and keeps all three routine completions.

The recovery search replays the exact prefix, consumes the lost slot and
searches only the time left. It minimizes unfinished reviews, then the routine
shortfall, then maximizes completed urgent and routine requests in that order.
An outstanding vote stays visible when no later reviewer can finish it.
The fixed comparison drops the missed vote and skips any finish that depended
on a missed start. Neither strategy borrows time beyond the deadline.

Run `node --test plan.test.mjs` to reproduce the stress test. For each of
4,096 six-slot calendars, take the selected plan if two routine completions
are feasible. Remove each scheduled vote separately. The test enumerates all
legal continuations independently and checks earlier ticket IDs.

| Outcome | Single missed votes |
| --- | ---: |
| More urgent completions than fixed assignments | 2,018 / 13,760 |
| An urgent review still unfinished after replanning | 1,014 / 13,760 |
| Routine target still missed after replanning | 5,742 / 13,760 |

These counts measure separate outcomes on synthetic shifts. Longer plans
contribute more trials. The experiment models a single lost slot with known
future coverage and no cost for moving later votes. It does not estimate
real absence rates. [Timefold's replanning guide](https://docs.timefold.ai/employee-shift-scheduling/latest/real-time-planning)
discusses fixing assignments during a disruption. [OR-Tools scheduling examples](https://developers.google.com/optimization/scheduling/employee_scheduling)
illustrate coverage constraints. This implementation uses neither library.

## Scope and credit

All names, paths, proof labels, fix records and workloads are synthetic. This is a decision simulator. It never fetches packages, checks signatures, authenticates people, installs changes or updates a repository. Actor names are test inputs. A real integration would need trusted identity, authenticated registry evidence and an independently protected log. The 72-hour policy is illustrative. Time alone cannot establish safety.

[GitHub's July 14, 2026 Dependabot announcement](https://github.blog/changelog/2026-07-14-dependabot-version-updates-introduce-default-package-cooldown/) describes a default three-day wait for version updates and immediate security updates. [Renovate's minimum release age guidance](https://docs.renovatebot.com/key-concepts/minimum-release-age/) explains missing timestamp handling. Patchline explores the separate problem of allocating finite reviewer time after eligibility is decided. Original implementation under the [repository license](../../LICENSE).
