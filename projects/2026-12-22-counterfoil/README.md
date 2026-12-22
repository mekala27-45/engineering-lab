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

The Pages build keeps decisions in browser storage. The loopback server
uses SQLite and can coordinate multiple tabs. The two stores are separate.
For a command-line report run `node cli.mjs`. An optional JSON filename accepts
the same normalized object as [the example](example.json). Use synthetic
fixtures only. Fields are strict, dates are UTC service days in December 2026,
counts and cents are nonnegative integers up to one billion per row. Each
source is capped at 100,000 rows. Normalize the provider format before import.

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
   endpoint. Other fixture IDs are gap, clean and mixed. Actions are query,
   accept and open. An immediate SQLite transaction checks the current
   revision before appending a decision. Stale and repeated actions return
   409. Unrecognized or matched items return 400.

## Reproduce

Run `./verify.sh` with Bash, Node, JDK 17+ and Chrome (set CHROME to the
binary path if necessary). There are no package installs. Run `node study.mjs`
for the benchmark alone.

Acceptance requires exact agreement with the Java decimal calculation on
all generated groups, detection of all five injected error classes, zero
alerts on clean controls, and one successful writer out of twelve competing
updates. Browser checks exercise selection, filtering, decisions, reopening
and restoration at 360 and 1280 pixels in both storage modes.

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

Grouping handles split lines but loses differences that cancel inside the
same group. Credits, tax, tiered pricing, incomplete exports and foreign
exchange are outside the contract. The browser store lacks transactional
multi-tab guarantees. The loopback server has no authentication or tenant
isolation. Keep it local. Use a separate database if changing fixtures.

## References

[FOCUS 1.4 Invoice ID](https://focus.finops.org/docs/specification/v1-4/columns/cost-and-usage/invoice-id/)
describes invoice scope. [Anthropic's usage and cost analytics documentation](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api)
describes model and workspace breakdowns. Counterfoil uses an original
synthetic schema, without vendor credentials, vendor rates or a compliance
claim. The [repository license](../../LICENSE) applies.
