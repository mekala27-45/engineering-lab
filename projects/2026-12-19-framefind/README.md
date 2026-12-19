# FrameFind

A tester writes “Inventory • Popup will not close when returning.” The existing ticket says “Dialog stuck over results.” With text alone, the ticket ranks fourth. Adding the screenshot moves it to first.

[Try the demo](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/) · [Benchmark results](results.json)

## Run

From this directory, serve the demo with Python 3.12.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo
```

Open [the local page](http://127.0.0.1:8000/). Select **Text only** and then **Reset case**. Try **Stale screenshot** next. Adding an unrelated attachment drops the right ticket from seventh to seventeenth. Editing the report hides the answer because the original label may no longer apply.

Run `./verify.sh` with Node 22 or newer. It checks syntax, trains the model, reproduces the results and tests input handling. The hosted run also requires Python and Google Chrome for the browser controls at 360 and 1180 pixels. Without Chrome, local runs report that skip.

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

The hybrid missed 50 first choices. Shared screen names can produce ties, and the screenshot can describe another problem. Scores support human review. Nothing closes a ticket automatically.

These are schematic screens from a single renderer. The splits reuse symptom templates and screen names. The experiment measures new renderings and wording within that family. It does not establish performance on real applications, unseen layouts or reports without a duplicate. The text baseline uses lexical overlap and can miss synonyms. A learned text retriever would be a stronger comparison.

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

## Context and credit

[GitHub’s January 2026 issue search preview](https://github.blog/changelog/2026-01-29-improved-search-for-github-issues-in-public-preview/) addresses vocabulary mismatch with semantic text search. [JANUS, 2024](https://arxiv.org/abs/2407.08610) studies visual scene matching and alignment for duplicate video reports. This smaller experiment isolates the value of one still attachment with a raw-pixel control. All fixtures and model weights are generated here. No external datasets, code packages or pretrained weights are required. See the repository [license](../../LICENSE).
