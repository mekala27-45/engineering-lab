# Timeproof

A maintenance model scores 381 of 400 held-out predictions correctly. The
warehouse contains an inspection recorded eight hours after the original
prediction, but its measurement timestamp points to two hours before the
prediction. How much of the apparent performance could have been served?

[Replay the feature history](https://mekala27-45.github.io/engineering-lab/2026-12-21-timeproof/) · [Arrival ledger](https://mekala27-45.github.io/engineering-lab/2026-12-21-timeproof/stream.html) · [Frozen study data](demo/evidence.json) · [Tests](test_history.py)

Run `python3 study.py demo` from this folder with Python 3.12. To try the
interactive replay, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory demo`
and open [the replay](http://127.0.0.1:8000/). No packages or keys are required.

## Try a decision

1. Select a pump in the replay. The two clocks show when each reading was measured
   and when the version entered the history. Click an inspection or late reading
   to see why a feature is unavailable.
2. Compare **Event time only** with **Available at cutoff**. The risk column uses
   the model trained on that query. Serving risk runs the same weights against
   the available features. Move the cutoff forward and watch corrections enter
   the known history. Reset to restore the prediction point.
3. Scroll to the holdout study. Each model is evaluated twice with the same
   outcomes and weights. The serving scores reflect the same historical feature
   contract for all three models.

## Architecture

The [history store](history.py) accepts append-only versions in SQLite. A batch
is atomic. Replaying an identical ID does nothing; conflicting content under
the same ID or competing versions at identical times reject the entire batch.
Rows identify an asset, feature, measurement hour, recording hour and value.
A null value is a retraction of that specific measurement. A production system
must assign recording time at the ingestion boundary and protect the log.

Three SQL policies share the same 12-hour lookback lower bound. The latest
snapshot ignores both upper bounds, event time enforces the measurement cutoff,
and the availability policy enforces both. A window function first selects the
newest eligible revision of each measurement, including retractions; a second
window selects the newest remaining non-retracted measurement. No eligible
reading yields a missing value and indicator in the model input. The cutoff and
TTL boundary are inclusive. The SQLite index starts with asset and feature.

The [study](study.py) generates 1,200 synthetic pumps with two noisy sensor
signals, a six-hour binary failure outcome, delayed writes, corrections and
retractions. It includes 8,553 versions. Some post-outcome inspections
intentionally encode outcome information, illustrating leakage; this is not a
realistic estimate of sensor performance. The first 800 pump decisions train
each of three logistic regressions with 250 full-batch gradient steps and
L2 regularization. Both the asset and time splits are disjoint; all training
labels become known before the first held-out decision. A constant training
prevalence is the fourth baseline.

The browser selects versions independently in JavaScript and computes
probabilities from the trained weights. The published bundle contains the first
12 holdout assets in chronological order, no personal data. All 400 cases remain
in the reproducible study.

## Results

Seed 61453. The holdout contains 167 positive and 233 negative outcomes.
Accuracy uses a fixed 0.5 threshold. Log loss evaluates the predicted probability,
where lower is better. Future and late selection counts use the 800 held-out
feature slots; missing values are included in the model.

| Retrieval at training | Offline correct | Serving correct | Offline log loss | Serving log loss |
| --- | ---: | ---: | ---: | ---: |
| Latest snapshot | 398/400 | 273/400 | 0.034720 | 0.655558 |
| Event time only | 381/400 | 269/400 | 0.134015 | 0.658143 |
| Available at decision | 268/400 | 268/400 | 0.590097 | 0.590097 |
| Training prevalence | 233/400 | 233/400 | 0.679932 | 0.679932 |

| Retrieval | Future measurement | Past measurement recorded late | Changed source ID vs serving | Missing |
| --- | ---: | ---: | ---: | ---: |
| Latest snapshot | 666 | 104 | 772 | 6 |
| Event time only | 0 | 647 | 652 | 12 |
| Available at decision | 0 | 0 | 0 | 59 |

The availability-aware model has worse offline accuracy than either leaking
model. It also has five fewer threshold-correct decisions than the latest
model in the serving comparison. Its serving probabilities have lower log
loss and Brier score, however, and offline and serving results match exactly.
The experiment establishes correctness against the synthetic availability
contract, not that this model is optimal for maintenance.

## Incremental online replay

Run `python3 online.py demo` or open the [arrival ledger](demo/stream.html)
through the local static server. The original study has one decision per pump.
This experiment instead revisits a fleet across 75 arrival cutoffs. It checks
whether an online feature store produces the same source rows as the offline
SQL query at every cutoff.

The [materializer](online.py) processes complete batches through a monotonic
recording-time frontier. It sorts neither the full history nor incoming batches:
a dictionary tracks the newest revision at each measurement hour, a min-heap
evicts expired measurement keys, and a bounded-window scan returns the latest
non-retracted measurement. All new source rows must fall after the prior
frontier and at or before the next one. Exact replays are safe after commitment;
conflicting IDs and ambiguous revisions reject a whole batch before mutation.
A late correction can revise an older measurement without overwriting a newer
one. A retraction removes only the measurement it names.

Seed 9347, 24 synthetic pumps, two sensors, 1,109 source versions, 28 duplicate
deliveries, 75 cutoffs, and 3,600 feature-slot comparisons against SQLite:

| Materialization strategy | Disagreements with historical SQL |
| --- | ---: |
| Last arrival wins (one row per sensor) | 641/3,600 |
| Version-aware incremental state | 0/3,600 |

Of the 641 baseline disagreements, 322 select the wrong source and 319 produce
a false missing value. Both compare IDs and full rows, including missing
values. The incremental engine retains at most 189 active measurement versions
at once; its exact identity and revision ledgers retain all 1,109 versions.
This measures retained records, not memory consumption or throughput. No
speedup or production reliability claim follows from this experiment.

The arrival-ledger UI steps through eight cutoffs with late correction,
retraction fallback, restoration of an older reading, and TTL expiration.
It reconstructs snapshots using the independent browser selector and compares
them with the frozen Python-generated trace. Rebuild that trace with
`python3 online.py write`.

This is an in-memory, single-writer model, not a distributed stream processor.
The frontier is a caller-supplied completeness guarantee for recording time;
it is not an event-time watermark. Recovery requires replay of the authoritative
history. Durable offsets, partition coordination, bounded deduplication and
timestamp authentication are left to a production integration. The exact
identity ledger trades memory for reliable conflict detection.

The [Flink 2.3 timing documentation](https://nightlies.apache.org/flink/flink-docs-release-2.3/docs/concepts/time/)
distinguishes device timestamps and processing progress.
[Apache Kafka 3.9.2's versioned store API](https://kafka.apache.org/39/javadoc/org/apache/kafka/streams/state/VersionedKeyValueStore.html)
describes retaining versions for timestamped retrieval. Timeproof implements a
different two-clock contract without either runtime.

## Verify

```sh
./verify.sh
```

The suite tests twelve concurrent writers replaying one reading, duplicate and conflicting writes, atomic rollback, time
boundaries, late corrections, retractions, reopen and missing readings. It
checks that appending after the cutoff cannot alter 80 earlier snapshots.
The independent browser implementation matches 7,200 feature selections and
3,600 learned probabilities from SQL and Python. It checks the committed
bundle against regenerated bytes; headless Chrome checks the replay interaction,
cutoff reset, inspection, summary and page width at 360 and 1280 pixels.
The additional online checks cover frontier rejection, atomicity, order invariance,
late corrections, exact replay after eviction, and TTL zero. Three seeded
fleet tests compare all online features with SQL. JavaScript checks 16 replay
snapshots and Chrome exercises both pages at the same two widths. Set
`TIMEPROOF_CHROME` to use a different Chrome binary.

To rebuild a bundle after changing the synthetic generator, use
`python3 study.py write`. GitHub Actions runs the same verification.

## Scope and sources

This is an offline audit and in-memory stream replay, not a production feature
store, distributed streaming system or prediction service. It assumes immutable recording timestamps, bounded
sensor histories, distinct arrival hours for versions of one measurement,
known event ordering and an accurate outcome definition. It does not model
clock skew, network partitions, distribution shift, correlated assets,
or cost-optimal operational thresholds. SQLite sorts eligible rows for each
lookup; a busy fleet could need incremental snapshots or a distributed feature
store. In exchange for tracking both clocks, storage grows with corrections.

The [Databricks feature join documentation](https://docs.databricks.com/aws/en/machine-learning/feature-store/time-series)
(updated September 11, 2026) describes reconstructing feature values at each
label timestamp. [Feast point-in-time joins](https://docs.feast.dev/v0.50-branch/getting-started/concepts/point-in-time-joins)
describe TTL relative to each observation. [DuckDB's ASOF planning article](https://duckdb.org/2025/02/19/asof-plans)
(February 19, 2025) discusses planning temporal joins. Timeproof adds a separate
recording-time cutoff and a controlled training/serving comparison. It does
not use those libraries or copy their code. All inputs are original synthetic
fixtures. The [repository license](../../LICENSE) applies.
