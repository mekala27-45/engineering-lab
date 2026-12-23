# Counterfoil

A synthetic model invoice and its usage export both total $68.35. Atlas was
billed $6.00 for three million input tokens after a rate change to $1.60 per
million. Orbit was billed for half of its three million cache reads. The
two $1.20 discrepancies cancel out.

[Review the invoice](https://mekala27-45.github.io/engineering-lab/2026-12-22-counterfoil/) ·
[Workload results](demo/results.json) · [Synthetic fixtures](demo/samples.mjs)

## Try it

Run `node server.mjs review.sqlite` with Node 22.13+ or 24 and open
[127.0.0.1:8080](http://127.0.0.1:8080/). Omit the filename for an in-memory
session. Choose **Offsetting charges**, flag the Atlas line, select Orbit
and inspect the quantity effect. Reopen a decision or export the annotated
report as JSON. **Clean control** shows a fully matched invoice.
Review actions record an opinion only. They never change a charge or contact a provider.

The Pages build saves decisions in IndexedDB. The loopback server uses
SQLite. The two stores are separate. Both check the selected charge's
revision inside a write transaction. Open the same invoice in two tabs and
flag different charges. **Refresh history** shows both decisions. If two
tabs change the same revision, the first write wins and the other tab shows
the saved history.

**Export review** reads the stored history again. If another tab changed a
decision, the history opens for inspection and the download pauses. Check the
new entries and export again. An unavailable store blocks the download.
The JSON reflects the last successful read. A later write belongs to a later
snapshot.

Run `node cli.mjs --verify-review SIM-offset.json` on a downloaded file.
The command rebuilds the named invoice from the bundled synthetic fixture,
compares the full report including source events and line amounts, then
replays each charge's revisions. Flagging Atlas once produces one query and
one open exception. A changed report or impossible transition exits with
status 1. A valid sequence can still be incomplete or edited. This offline
check cannot establish authorship or freshness against another store.

The first visit to each invoice imports its previous localStorage log once,
leaving the original intact. Reload any older tabs before reviewing. Changes
made in the old version after import stay in the old log. An invalid history
or unavailable storage disables saves and exports. After an uncertain write,
refresh to check what committed before trying again.
For a command-line report run `node cli.mjs`. An optional JSON filename accepts
the same normalized object as [the example](example.json). Use synthetic
fixtures only. Fields are strict, dates are UTC service days in December 2026,
counts and cents are nonnegative integers up to one billion per row. Each
source is capped at 100,000 rows. Normalize the provider format before import.

## Catch a missing workspace

Open [Check delivery](https://mekala27-45.github.io/engineering-lab/2026-12-22-counterfoil/#delivery).
The Atlas files balance at $37.15. Both Orbit files are missing, so the
review silently loses $31.20 if it only compares available groups. Restore
one file at a time. The check releases the $68.35 invoice only after all
four files verify. Try an old run, a changed amount or a retry. The replay
runs separately from saved review decisions.

Run `node cli.mjs --delivery demo/delivery.json` for the complete receipt.
On an incomplete batch the CLI exits with status 1 and leaves stdout empty.
Use the original single-document command only for already assembled inputs.

The synthetic [source](make-delivery.mjs) writes a manifest before transport.
Each entry lists a unique file ID, source, row count and SHA-256 digest of
the exact UTF-8 JSON text in the part's body. The [reader](demo/delivery.mjs)
checks the run ID and digest, validates counts, parses exact integers and
assembles rows in manifest order. A repeated file counts once. A conflicting
copy holds the whole batch, even if another copy was good. Replace bad files
and recheck the batch. Only then does reconciliation run.

This mode takes one USD invoice with both sources present, at most 256
nonempty files, 1,024 delivered copies and 100,000 rows per source. It
uses ordinary group pricing. The inner texts are limited to 67,108,864
UTF-16 code units in total, including retries. The whole envelope is
loaded into memory. The demo bundles the manifest and the files for
reproducibility. In practice the manifest must come from a trusted source.
A digest cannot identify a missing file omitted by the producer, prove
that a run is current or authenticate a replaced manifest.

Run `node delivery-study.mjs` to repeat the [delivery study](demo/delivery-study.json).
Across the 15 proper subsets of four files, group checks missed three
incomplete inputs, including the empty batch. The manifest held all 15.
All 24 arrival orders with 16 retry subsets each reproduced the same
report. All 36 cases with a stale, truncated or changed file were held.
These are exhaustive cases for the stated small fixture and fault model.

## Find a misplaced cent

Select **Misallocated cent**. Every group balances. Three Atlas lines cost
400.8, 300.3 and 298.9 cents before rounding. Their whole cents add to 998.
The two largest fractions, 0.9 and 0.8, earn the two remaining cents.
Move one cent from L02 to L01 to get $4.01, $3.00 and $2.99. The invoice
stays at $68.35. A reviewer can flag this group and verify the exported
decision with `node cli.mjs --verify-review SIM-split.json`.

Add `"allocation": "largest-remainder"` at the root of a synthetic invoice
only when that rule is part of the contract. Without it, split lines are
checked in aggregate. First resolve quantity and pricing differences.
Only groups with matching tokens and amounts enter the allocation check.

The engine sorts exact fractional remainders. At the cutoff, ties go to
lines already billed above their floor first, then to line IDs for stability.
This minimizes the cents moved because another cent on such a line reduces
absolute error by one, while adding it elsewhere increases error by one.
The transfer is the sum of excess cents. A second pass over the shortfalls
would count the same money twice. Sorting costs O(n log n) per split group.

Run `node allocation-study.mjs`. For 1,000 three-line groups with exact prices
from 1.0 to 1.9 cents in tenths, the [study](allocation-study.mjs) enumerates
every nonnegative whole-cent split of the rounded budget. It minimizes
squared rounding error independently, then checks the target and minimum
transfer for each candidate. Rounding a line up instead of down changes
squared error by one minus twice its fractional part. This favors the largest
fractions. There were 97 groups with multiple valid answers.

| Check | Invalid splits flagged | Valid splits flagged |
| --- | ---: | ---: |
| Group totals | 0/16,341 | 0/1,104 |
| Largest remainder | 16,341/16,341 | 0/1,104 |

Rounding each line separately flagged 444 valid splits. These [results](demo/allocation.json)
cover a constructed grid. They do not estimate vendor accuracy or identify
which request belongs on a split line. The separate stress test shifts
15 cents between the first and last of 100,000 lines.

## Exact JSON imports

A charge of `600.00000000000001` cents rounds to 600 in JavaScript. A revision
of `1e-400` becomes zero. Both can pass an integer check after decoding.
The [input reader](demo/json.mjs) checks the original number tokens and rejects
repeated keys within an object, including escaped spellings of the same key.
It accepts exact integer equivalents such as `600.0` and `6e2`. The CLI,
review API and browser history import share this check. The extra pass costs
a scan of the document and a set of field names per open object. Already
rounded data from an upstream exporter cannot be recovered.

Run `node --test tests.mjs` to repeat the decimal comparison. On 24,576
synthetic tokens, exact rational arithmetic identified 5,130 safe integers
and 19,446 invalid values. Checking only the decoded number let 10,260 of
the invalid values through. The input reader agreed with the reference on
every token. The grid intentionally includes underflow and near-integer
values. These counts describe parser behavior, not real invoice prevalence.

## Reconciliation contract

1. Validate both sources. Collapse identical replays by request ID and revision
   or by invoice line ID. Reject conflicting copies, even for old revisions.
   Select the highest revision per request and drop voids.
2. Input includes cached reads. Split the meters before applying rates. Group
   by workspace, model, rate window and meter within one USD invoice. Sum
   split lines and retain groups present on either side. Missing groups and
   quantity discrepancies count even at zero net cost.
3. The fictional Swift rate is $2 per million regular input tokens. Deep is
   $4. Cache reads cost one quarter and output costs four times the input
   price. All rates drop 20% on December 16. Integer arithmetic rounds half
   up once per group. Quantity effect equals repriced billed volume minus
   repriced metered volume. Price effect is the remaining difference and
   includes any rounding residual.
4. The client and service share [the engine](demo/engine.mjs). GET
   `/review/offset` returns the decision log. POST the JSON object
   `{"item":"Atlas/swift/1/input","version":0,"action":"query"}` to the same
   endpoint. Other fixture IDs are gap, clean, split and mixed. Actions are query,
   accept and open. An immediate SQLite transaction checks the current
   revision before appending a decision. Stale and repeated actions return
   409. Unrecognized or matched items return 400.

## When a saved review is inconsistent

A reviewer can be looking at revision 2 of one charge while a different
charge skips straight to revision 2. Checking just the selected charge
allowed a read and another write in all seven damaged test databases.
Run `node --test history.test.mjs` to reproduce the cases.

The service now replays every decision on that invoice in insertion order.
A gap, repeated action, reversed revision, matched charge, fractional
revision, null action or initial reopen stops both requests (HTTP 503).
All seven histories stayed unchanged. The other invoice remained editable.
The interface disables decisions and export. Preserve the database for
inspection and refresh after restoring a known good copy.

The write path holds a [SQLite writer lock](https://www.sqlite.org/lang_transaction.html)
through replay and insertion. It returns the committed snapshot. A failed
insert leaves the revision available for retry. SQLite's
[type affinity](https://www.sqlite.org/datatype3.html) alone does not ensure
whole revisions. The tests also change revision 3 after 10,001 decisions
and confirm that both reads and writes stop.

Replay takes linear time per request and holds the writer lock longer.
This fits small review logs. It cannot authenticate reviewers or detect
an edit or truncation that still leaves a valid sequence.

## Reproduce

Run `./verify.sh` with Bash, Node, JDK 17+ and Chrome (set CHROME to the
binary path if necessary). There are no package installs. Run `node study.mjs`
for the benchmark alone.

Acceptance requires exact agreement with the Java decimal calculation on
all generated groups, detection of all five injected error classes, zero
alerts on clean controls, and one successful writer out of twelve competing
updates. Browser checks exercise selection, filtering, decisions, reopening
and restoration at 360 and 1280 pixels in both storage modes. Two same-origin
frames start from a shared snapshot and race first on different groups and
then on the same group. A separate test runs all 24 orderings of four
decisions against two groups. The browser tests also cover malformed history
and one-time import. The harness captures the download payload, passes it
through the CLI verifier and simulates storage failure before another export.

Seed 22612 produces 120 invoices, 31,080 usage rows including retries,
revisions and voids, and 5,760 group prices. [Oracle.java](Oracle.java)
independently selects revisions and computes prices with BigDecimal from
the raw rows. The generator uses the Java prices and JavaScript grouping
keys and token quantities for clean lines, then mutates 20 invoices per
class. The Java check validates pricing and group coverage. Quantity and
matching behavior also have [hand-calculated tests](tests.mjs).

| Detector | Altered flagged | Clean flagged |
| --- | ---: | ---: |
| Compare totals | 40/100 | 0/20 |
| Compare charge groups | 100/100 | 0/20 |

The total check misses offsetting amounts, a missing line whose charge
moves to another group, and a one-token change. It catches the direct price
increase and extra workspace. The fixture deliberately isolates these cases.
The result measures detection under known mutations, without estimating real
billing error rates or savings.

Without an allocation policy, group totals hide offsetting line changes. Credits, tax, tiered pricing and foreign
exchange are outside the contract. Browser history is local to the current origin and
browser profile. Clearing site data can erase it. The loopback server has no authentication or tenant
isolation. Keep it local. Use a separate database if changing fixtures.

## References

[Azure Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-improved-exports?tabs=azure-portal)
describes reassembling every partition listed in an export manifest.
[AWS report versioning](https://docs.aws.amazon.com/cur/latest/userguide/understanding-report-versions.html)
describes per-assembly manifests. The delivery fixture uses its own schema.

[Stripe's rounding examples](https://docs.stripe.com/tax/tax-rates)
illustrate how rounding at different levels changes a total.
[MoneyPHP's allocator](https://github.com/moneyphp/money/blob/master/src/Money.php)
distributes a budget by weights. Counterfoil checks an existing allocation
against exact token prices and accepts tied alternatives. The synthetic
rule is specific to this example.

[RFC 8259, section 6](https://www.rfc-editor.org/rfc/rfc8259.html#section-6)
describes JSON number precision limits. [RFC 7493, section 2.3](https://www.rfc-editor.org/rfc/rfc7493.html#section-2.3)
defines duplicate names after escape processing. Counterfoil applies those
checks to its own integer-only schema.

The [HTML storage specification](https://html.spec.whatwg.org/multipage/webstorage.html)
explains why a read followed by a write in localStorage can lose an update.
[IndexedDB transaction scheduling](https://www.w3.org/TR/IndexedDB-3/#transaction-scheduling)
serializes writes with overlapping scopes. Keeping one log per invoice makes
review replay simple but rewrites the log on each decision. This design fits
the small synthetic invoices here.

[FOCUS 1.4 Invoice ID](https://focus.finops.org/docs/specification/v1-4/columns/cost-and-usage/invoice-id/)
describes invoice scope. [Anthropic's usage and cost analytics documentation](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api)
describes model and workspace breakdowns. Counterfoil uses an original
synthetic schema, without vendor credentials, vendor rates or a compliance
claim. The [repository license](../../LICENSE) applies.
