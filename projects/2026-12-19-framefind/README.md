# FrameFind

A tester writes “Inventory • Popup will not close when returning.” The existing ticket says “Dialog stuck over results.” With text alone, the ticket ranks fourth. Adding the screenshot moves it to first.

![FrameFind compares the incoming screenshot with a ranked ticket and shows five selectable previews](review.png)

[Phone preview](phone.png) · [Standalone comparison](FrameFind-Scale.html) · [Reproduce the measurements](SCALE.md)

[Try the published 30-ticket demo](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/) · [Interactive case study](https://mekala27-45.github.io/writing/framefind-screenshot-search) · [Benchmark results](results.json)

[Search at scale](SCALE.md) compares a four-worker index with a full scan and a text shortlist over 30,000 synthetic tickets. [The standalone demo](FrameFind-Scale.html) lets you inspect ranked screenshot pairs, highlight changed pixels, enter a new report and check its ranking on demand. Try an indexed search with Node 22 from this directory.

```sh
node search.mjs --verify "mobile north build120 Inventory loading bars never finish"
```

The first hit is ticket 11121. The command checks all five ranked results against a full scan and an independent check of the saved vectors. For a visual walkthrough, save the raw standalone HTML file and open it in a browser. Select **Text shortcut**, then choose **Rank 3 · #15269** to inspect the first ticket the shortcut missed on report 101.

[Compare suggestion rules](POLICIES.md) on 180 reports with and without the matching ticket. At a 5% validation limit, adding a lead threshold returned four more correct suggestions and 18 more mistakes on the test set. [Open the comparison](https://mekala27-45.github.io/engineering-lab/2026-12-19-framefind/policies.html).

## Run

From this directory, serve the demo with Python 3.12.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo
```

Open [the local page](http://127.0.0.1:8000/). Select **Text only** and then **Reset case**. Choose **Stale screenshot** and open **Inspect known match**. That ticket falls from seventh to seventeenth when the unrelated attachment gets 40% of the weight. Move the inspection slider back to zero to preview the text ranking. **Apply weight to search** updates the entire list. Closing the comparison leaves the search unchanged. You can also show all 30 tickets and open any candidate to trace its rank. Editing the report hides the answer because the original label may no longer apply.

From the small archive, choose **Inspect report 104 in 30,000 tickets**. The comparison opens the same synthetic screenshot and report with an added client, region and build. **Original demo** returns to the corresponding small example. The link only carries the synthetic report number. Edits, image weight and failure settings stay in their original view.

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

Comparing the same reports side by side, the right ticket moved into first place 52 times and dropped out twice. In 24 of those 52 gains, the correct ticket was already tied for first on text alone. Run `node --test --test-name-pattern=paired tests.mjs` to reproduce the breakdown by attachment type.

The hybrid missed 50 first choices. Shared screen names can produce ties, and the screenshot can describe another problem. Scores support human review. Nothing closes a ticket automatically.

These are schematic screens from a single renderer. The splits reuse symptom templates and screen names. The experiment measures new renderings and wording within that family. It does not establish performance on real applications, unseen layouts or reports without a duplicate. The text baseline uses lexical overlap and can miss synonyms. A learned text retriever would be a stronger comparison.

## Context and credit

[GitHub’s January 2026 issue search preview](https://github.blog/changelog/2026-01-29-improved-search-for-github-issues-in-public-preview/) addresses vocabulary mismatch with semantic text search. [JANUS, 2024](https://arxiv.org/abs/2407.08610) studies visual scene matching and alignment for duplicate video reports. This smaller experiment isolates the value of one still attachment with a raw-pixel control. All fixtures and model weights are generated here. No external datasets, code packages or pretrained weights are required. See the repository [license](../../LICENSE).
