# FrameFind

A tester writes “Inventory • Popup will not close when returning.” The existing ticket says “Dialog stuck over results.” With text alone, the ticket ranks fourth. Adding the screenshot moves it to first.

[Compare the report with the highest-ranked screenshot](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/). The third frame marks pixels whose absolute grayscale difference reaches the threshold. Raise the threshold to suppress small changes. This diagnostic is independent of the retrieval score. The frames are aligned synthetic images, so the map cannot establish that two bugs have the same cause.

[Try a 12-report practice round](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/practice.html). Decide whether to link a ticket, mark the report new or hold it for more evidence. The answer key appears after the last decision.

![FrameFind compares the incoming screenshot with a ranked ticket and shows five selectable previews](review.png)

[Phone preview](phone.png) · [Standalone comparison](FrameFind-Scale.html) · [Reproduce the measurements](SCALE.md)

[Try the published 30-ticket demo](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/) · [Interactive case study](https://mekala27-45.github.io/writing/framefind-screenshot-search) · [Benchmark results](results.json)

[Search at scale](SCALE.md) compares a four-worker index with a full scan and a text shortlist over 30,000 synthetic tickets. [The standalone demo](FrameFind-Scale.html) lets you inspect ranked screenshot pairs, highlight changed pixels, enter a new report and check its ranking on demand. Try an indexed search with Node 22 from this directory.

```sh
node search.mjs --verify "mobile north build120 Inventory loading bars never finish"
```

The first hit is ticket 11121. The command checks all five ranked results against a full scan and an independent check of the saved vectors. For a visual walkthrough, save the raw standalone HTML file and open it in a browser. Select **Text shortcut**, then choose **Rank 3 · #15269** to inspect the first ticket the shortcut missed on report 101.

To follow one report through the hosted studies, choose **Stale screenshot** in triage. Open [report 243 with its match removed](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/replay.html#report=243) or [compare the two rules](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/policies.html#report=243). Both open case 143. The return link follows the selected comparison. Only the synthetic report number travels in the URL. Edits and slider settings stay on the original page.

[Remove the matching ticket](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/replay.html) or open [the offline replay](FrameFind.html). Compare suggestions before and after removing the known match. Try a stale screen event and inspect the distribution of mistakes. To rebuild this replay, run `node offline.mjs`.

[Compare suggestion rules](POLICIES.md) on 180 reports with and without the matching ticket. At a 5% validation limit, adding a lead threshold returned four more correct suggestions and 18 more mistakes on the test set. [Open the comparison](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/policies.html).

## Run

From this directory, serve the demo with Python 3.12.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo
```

Open [the local page](http://127.0.0.1:8000/). Select **Text only** and then **Reset case**. Choose **Stale screenshot** and open **Inspect known match**. That ticket falls from seventh to seventeenth when the unrelated attachment gets 40% of the weight. Move the inspection slider back to zero to preview the text ranking. **Apply weight to search** updates the entire list. Closing the comparison leaves the search unchanged. You can also show all 30 tickets and open any candidate to trace its rank. Editing the report hides the answer because the original label may no longer apply.

From the small archive, choose **Inspect report 104 in 30,000 tickets**. The comparison opens the same synthetic screenshot and report with an added client, region and build. **Original demo** returns to the corresponding small example. The link only carries the synthetic report number. Edits, image weight and failure settings stay in their original view.

Run `./verify.sh` with Node 22 or newer. It checks syntax, trains the model, reproduces the results and tests input handling. The hosted run also requires Python and Google Chrome for the browser controls at 360 and 1180 pixels. Without Chrome, local runs report that skip.

## Review a batch before seeing the answers

Start with batch 1. Browse the ranked tickets next to the incoming screenshot and choose a disposition. Undo the last choice while the batch is open. Reload to resume or switch batches without losing a decision. The final comparison shows wrong links, missed duplicates, correct decisions and unresolved holds on the same 12 reports. Clearing a batch removes only its choices.

The [batch builder](demo/rounds.mjs) shuffles 180 synthetic test reports with seed 619 into 15 disjoint batches. Six reports per batch have no matching ticket. For the other six, it removes an unrelated ticket. Every search rebuilds or reuses an index fitted to the 29 remaining tickets. Both the reviewer and the baseline see the same candidates. The links in the answer key return to the original 30-ticket archive.

| Fixed policy | Correct / 180 | Wrong links | Missed duplicates | Held |
| --- | ---: | ---: | ---: | ---: |
| Always link the first result | 68 | 112 | 0 | 0 |
| Always mark new | 90 | 0 | 90 | 0 |
| Hold every report | 0 | 0 | 0 | 180 |

The first policy gets 5 of 12 right in batch 1. Across all batches it links 90 reports with no match and picks the wrong ticket on 22 other reports. Half the reports deliberately lack a match. That rate drives the comparison. The original benchmark below always includes the answer. These are policy counts on synthetic inputs. There are no measured human results.

[IndexedDB](demo/round-store.mjs) stores one record per batch containing only a revision and up to 12 choices. Each write reads and compares the revision in the same transaction. If another tab saved first, the stale tab shows the committed state and asks for a fresh decision. Undo and clear both advance the revision. An unavailable database at startup enables temporary practice with a visible warning. If an active transaction fails, the page stops accepting decisions for that view until it reloads successfully.

This exercise hides labels in the interface. The synthetic fixtures and code remain public. Anyone using the same browser profile and origin can access saved decisions. Clearing browser storage loses them. No account, tracker or remote database is involved.

Run `node --test rounds.test.mjs` for assignment, scoring and state transitions. Run `python3 practice_check.py` with Chrome for two concurrent views, resume, undo, reveal and batch isolation. The [IndexedDB transaction rules](https://www.w3.org/TR/2026/WD-IndexedDB-3-20261030/#transaction-scheduling) explain why the read and write belong together. [Research on repeated algorithm exposure](https://arxiv.org/abs/2607.27701) gives context for interpreting assisted decisions. Repeated attempts on familiar examples cannot measure independent performance.

## How the search works

1. [Generate](demo/fixtures.mjs) grayscale dashboard images with varying margins, contrast, row contents and six visual symptoms. The archive contains one ticket per screen and symptom across five screens. Every query has one relevant ticket and 29 negatives.
2. [Train](demo/encoder.mjs) a small classifier on 480 independent synthetic images for 16 epochs using stochastic gradient descent and cross-entropy. Each 64 × 48 image becomes 192 mean darkness values after 4 × 4 pooling. Use the 16 ReLU activations before the six-class output as the search vector. The browser trains from a fixed seed without a download.
3. [Rank](demo/search.mjs) by a weighted average of binary TF-IDF cosine similarity and image cosine similarity. Fit IDF on the archive. Missing attachments use the entire text score. Ticket number breaks ties. The search function reads only text and image bytes from a query.
4. Choose each image weight on 180 validation reports by mean reciprocal rank (MRR), testing 0 to 1 in steps of 0.1. Ties at five decimal places favor less image weight. Freeze both weights before scoring 180 separate test reports. The archive, validation and test sets use different seeds. The query sets also use different context phrases.

## Held-out replay

| Method | Image weight | First | Top three | MRR |
| --- | ---: | ---: | ---: | ---: |
| Text alone | 0 | 80/180 | 100/180 | 0.56087 |
| Text and pooled pixels | 0.6 | 112/180 | 147/180 | 0.73735 |
| Text and learned features | 0.4 | 130/180 | 157/180 | 0.81053 |

The regression checks require the encoder to beat both baselines at rank one and put at least 150 targets in the top three. The [tests](tests.mjs) also check for duplicate image vectors across splits, missing-image parity and label leakage through the query interface.

| Attachment | Text first | Hybrid first |
| --- | ---: | ---: |
| Relevant | 62/134 | 113/134 |
| Stale | 5/24 | 4/24 |
| Missing | 13/22 | 13/22 |

Comparing the same reports side by side, the right ticket moved into first place 52 times and dropped out twice. In 24 of those 52 gains, the correct ticket was already tied for first on text alone. Run `node --test --test-name-pattern=paired tests.mjs` to reproduce the breakdown by attachment type.

The hybrid missed 50 first choices. Shared screen names can produce ties, and the screenshot can describe another problem. Scores support human review. Nothing closes a ticket automatically.

These are schematic screens from a single renderer. The splits reuse symptom templates and screen names. The experiment measures new renderings and wording within that family. It does not establish performance on real applications, unseen layouts or reports without a duplicate. The text baseline uses lexical overlap and can miss synonyms. A learned text retriever would be a stronger comparison.

## How much do ticket numbers matter?

[Try the tie analysis](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/ties.html). Choose **Stale screenshot**, then switch from full precision to two decimals. A positive margin means more correct first choices for the hybrid. Select a row to inspect a concrete priority order, then open a changed report in triage.

Text search has 60 first-place ties. The hybrid has five. Instead of letting each report break its own ties, assign **one priority order** to all 30 tickets. Keep it fixed across both methods and all 180 reports. Freeze the trained model and validation weight. Change only the order used to resolve equal final scores.

| Reports | Scoring | Hits by ID, text / hybrid | Hybrid margin across orders | Mean margin |
| --- | --- | --- | --- | --- |
| All 180 | Full precision | 80 / 130 | +49 to +52 | +49.75 |
| All 180 | Two decimals | 80 / 131 | +47 to +52 | +49.75 |
| 24 stale | Full precision | 5 / 4 | −4 to 0 | −1.25 |
| 24 stale | Two decimals | 5 / 5 | −3 to +1 | −0.75 |
| 22 missing | Either | 13 / 13 | 0 | 0 |

With full precision, the margins +49, +50, +51 and +52 account for 27/64, 27/64, 9/64 and 1/64 of all orders. The aggregate gain survives every tie order. On stale screenshots the hybrid never beats text at full precision. Rounding final scores is a stress test. The original ranking stays unchanged.

[The counter](demo/ties.mjs) groups overlapping ties that include the known match. Within each group it uses subset dynamic programming. The first ticket drawn from a tie decides its contribution. Combining group histograms and accounting for interleavings counts all 30! orders with integer arithmetic. The algorithm rejects components larger than ten tickets to bound browser work. It assumes one relevant ticket per report and uniform random priority. The ranges describe sensitivity to ordering on this fixed dataset.

Run `node --test ties.test.mjs` to reproduce all eight settings. A separate seven-ticket oracle checks all 5,040 permutations. The tests also replay one order per margin and independently compute the mean using fractional credit.

[McSherry and Najork, ECIR 2008](https://www.microsoft.com/en-us/research/publication/computing-information-retrieval-performance-measures-efficiently-in-the-presence-of-tied-scores/) describe averaging metrics across ties. [Yang et al., ACL 2026](https://aclanthology.org/2026.acl-short.33/) study ties from lower precision. This experiment rounds final scores only and keeps the same priority across queries.

## When the matching ticket is missing

A search result can look convincing even if the bug has never been reported. In **What if the duplicate is missing?**, choose **Wrong screen** and switch to **Score only**. Issue 110 covers squeezed rows in Orders. With 110 removed, the model suggests issue 125 in Billing. It matched the symptom but missed the screen.

For each report, search the original archive and then remove the matching issue and rebuild the text index. Keeping the other 29 tickets makes the second search a hard negative. These are 180 paired reports, not 360 independent samples.

Using the original 40% image weight when available, allow at most 9 false suggestions on 180 validation queries with the answer removed. The tenth highest validation score sets a cutoff of 0.897433. Round to six decimals, require a unique top score strictly above the cutoff and defer the rest. The cutoff is fixed before the test replay.

| Decision on the same 180 reports | Always suggest first | Apply cutoff |
| --- | ---: | ---: |
| Correct suggestion with duplicate present | 130 | 56 |
| Wrong suggestion with duplicate present | 50 | 0 |
| Deferred with duplicate present | 0 | 124 |
| False suggestion with duplicate absent | 180 | 9 |

This conservative rule gives up 74 correct suggestions. It is useful for a short review queue but costly when missing a duplicate matters. The validation budget gives no guarantee for new reports. This reuses the original ranking test set, and removing a ticket does not simulate every kind of new bug. The demonstration never changes an issue.

Run `./verify.sh` to reproduce [the paired results](screening.json). The [score cutoff](demo/screening.mjs) uses ranked scores and IDs. Only the evaluation harness uses the known label to remove a ticket and check the outcome.

The [CRUMQs paper, October 2025](https://arxiv.org/abs/2510.11956) studies missing evidence in question answering. The paired ticket experiment adapts that evaluation question to duplicate search. The [scikit-learn threshold guide](https://scikit-learn.org/stable/modules/classification_threshold.html) explains why tuning decisions should use separate validation data.

## Does a matching screen name help?

All nine false suggestions in the first replay crossed screen boundaries. Keep the original ranking and check the declared screen on the winning ticket. Defer if the report has no single recognized screen or if the two screens disagree. A lower-ranked candidate never moves up by default.

Try **Wrong screen** and switch between **Score only** and **Score + screen check**. Ticket 125 keeps its score but gets deferred. Then try **Wrong symptom** with the lower cutoff. Both reports refer to Returns, yet a stuck dialog and an empty table are different bugs.

| Rule | Cutoff | Correct / present | Wrong / present | Deferred / present | False suggestions / absent |
| --- | ---: | ---: | ---: | ---: | ---: |
| Score only | 0.897433 | 56 | 0 | 124 | 9 |
| Check screen | 0.897433 | 56 | 0 | 124 | 0 |
| Check screen and refit cutoff | 0.662394 | 67 | 10 | 103 | 15 |

Each column uses 180 reports. The lower cutoff fit the same nine-error validation budget by counting blocked candidates as zero. It exceeded the budget on the replay. The demo defaults to the original cutoff with the screen check. This rule was motivated by errors on these very reports, so the zero is exploratory.

### What happens when the screen field is unreliable?

[The stress test](stress.mjs) creates 120 new schematic images across five screens, six symptoms and four contexts per combination. One context uses a stale attachment. Reuse each image and issue body under four field conditions, rebuilding the query scores each time. The model, archive, weight and cutoffs stay fixed.

| Screen field | Correct / present | Wrong / present | Deferred / present | False suggestions / absent |
| --- | ---: | ---: | ---: | ---: |
| Correct | 45 | 0 | 75 | 0 |
| Missing | 0 | 0 | 120 | 0 |
| Two screens | 0 | 0 | 120 | 0 |
| Incorrect but recognized | 0 | 45 | 75 | 45 |

Each row shows the screen check with the original cutoff. The field is the prefix before the bullet in a report or the slash in a ticket. The [rule](demo/scope.mjs) never reads the answer key. A reporter selecting the wrong screen can still produce a confident mistake. These controlled perturbations share a renderer and vocabulary with the initial experiment. Their frequencies do not estimate real reporting errors.

Run `./verify.sh` for the original benchmarks, both cutoff fits and [all four stress conditions](scope-results.json). The [GitHub form schema](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-githubs-form-schema) supports dropdowns, and [GitHub's August 2026 release](https://github.blog/changelog/2026-08-07-connecting-issues-and-multi-select-field-support/) describes multi-select fields. The demo simulates these cases offline.

## Check the app screen at capture time

Open **Which screen was open?** in the branch demo. The report names Inventory, but the simulated app was on Billing. The Inventory ticket scores 0.955. A fresh Billing event blocks it. Select **Inventory, 5 seconds ago** to reproduce a shared error. A bad app event and a bad label can agree.

The [lookup](demo/capture.mjs) uses the latest screen change at or before capture in the same session and tab. It ignores later events, tolerates reordering and collapses duplicates. The 30-second freshness limit is inclusive and chosen for this demonstration. Conflicting simultaneous events, unrecognized screens and invalid times cause deferral. Neither policy can promote a runner-up.

- **Require** a fresh event that agrees with the report.
- **Allow fallback** to the existing screen check only for missing or expired events.

### A deliberately noisy event stream

Reuse the 120 stress reports with both correct and incorrect labels. Each report receives the same event condition under both labels. A fixed shuffle assigns 72 accurate observations, plus 12 each missing, expired, conflicting or incorrectly recorded. The incorrect event repeats the incorrect label to test a shared failure.

| Rule | Correct suggestions with clean labels | Wrong suggestions with incorrect labels |
| --- | ---: | ---: |
| Screen check alone | 45/120 | 45/120 |
| Require fresh agreement | 22/120 | 4/120 |
| Allow fallback | 33/120 | 15/120 |

The matching ticket is present in both columns. In this replay, fallback recovers 11 correct suggestions and also lets 11 more wrong ones through. A reviewer deciding whether to enable fallback has to weigh those costs. With accurate events throughout, fresh agreement keeps all 45 correct suggestions and blocks all 45 wrong ones. With consistently incorrect events, all 45 wrong suggestions survive.

These are sensitivity tests on generated events. The simulator knows the original screen and separately corrupts the report and event. The decision receives only the ranked list, report text, cutoff and capture context. Results depend on the fault mix and random seed. The screen events are simulated inputs, not inferred from pixels. The demo collects no telemetry.

Run `./verify.sh` for [all event conditions](capture-results.json), including the archive with the duplicate removed. The [Firebase screen-view guide](https://firebase.google.com/docs/analytics/screenviews/) describes screen changes. [DuckDB's February 2025 article](https://duckdb.org/2025/02/19/asof-plans) explains the temporal lookup. The implementation uses plain JavaScript.

### What changes if we shuffle the faults?

With fresh evidence required, the seeded replay made four wrong suggestions on incorrectly labeled reports. Across uniform assignments of the same event mix, the mean is 4.5 and the 5th to 95th percentiles are 2 and 7. On clean labels, the replay kept 22 correct suggestions, below the 5th percentile of 23.

![Replay counts and percentiles across assignments of the same synthetic events](demo/assignment.svg)

The [calculation](assignment.mjs) checks every report against every event type. The same 45 reports pass the baseline under both label conditions. A wrong suggestion survives the strict check only when one of those reports gets one of the 12 incorrect app events. The overlap of two fixed-size groups under uniform shuffling follows a hypergeometric distribution.

Fallback also accepts the 24 missing or expired events. On these fixtures, every assignment adds exactly as many correct suggestions under clean labels as wrong ones under incorrect labels. The increase averages nine in each condition. Real reports can have a different mix of label errors.

[Exact counts and ranges](assignment-results.json) describe these fixed reports and fault counts. They do not quantify performance on future reports. The tests verify the calculation by sequential sampling probabilities and enumerate all small subsets through eight reports. See [SciPy's sampling definition](https://docs.scipy.org/doc/scipy/tutorial/stats/discrete_hypergeom.html) and [R's discrete quantile definition](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/Hypergeometric.html).

## Context and credit

[GitHub’s January 2026 issue search preview](https://github.blog/changelog/2026-01-29-improved-search-for-github-issues-in-public-preview/) addresses vocabulary mismatch with semantic text search. [JANUS, 2024](https://arxiv.org/abs/2407.08610) studies visual scene matching and alignment for duplicate video reports. This smaller experiment isolates the value of one still attachment with a raw-pixel control. All fixtures and model weights are generated here. No external datasets, code packages or pretrained weights are required. See the repository [license](../../LICENSE).
