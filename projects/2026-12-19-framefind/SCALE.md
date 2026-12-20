# Searching 30,000 tickets in FrameFind

A text shortlist can return the right first result while dropping other useful matches. To see it happen, run this from the FrameFind directory with Python 3.12.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo
```

Open [the search comparison](http://127.0.0.1:8000/scale.html). Report 101 describes loading placeholders in Inventory. With 40% image weight, reranking 20 text matches retains three of the full scan's first five tickets. Select **Text only** and **Run search**. All five return. Underlined ticket numbers identify substitutions.

## Search earlier builds of the same client

Report 101 comes from mobile in the north region on build 120. Choose **Earlier builds**. None of the five global matches qualifies, but there are 600 eligible tickets on builds 100 through 119. Ticket #3457 ranks first among those. Pick **Build 119** to inspect #11853 and the other four matches for just that release. The bars show the highest similarity for each earlier build. Report 127 starts at build 100 and has no earlier results.

The [release index](demo/history.mjs) groups references to the saved vectors by client, region and build. Search stops at the current build, scores only the eligible groups and merges their local top five. A sixth-place ticket already has five better candidates in its own group. Duplicate scores use the smaller ID first. This adds one reference per ticket, plus a directory of builds. The coordinator scans at most 1,170 eligible vectors on this fixture. The global search still runs to show the comparison.

The [benchmark](history-benchmark.mjs) compares this result with an exhaustive scan restricted to eligible tickets. It separately measures how many of those five would survive filtering after a global search of depth 5 or 100. Run `node history-benchmark.mjs` with Node 22. Each of the 180 reports runs twice, including the two empty histories. The first pass keeps the current build in the query. The second removes only that token from scoring. Both use the same client, region, build cutoff, screenshot, fitted vocabulary and archived vectors. The reference ranking is recomputed for each query. In the first pass, all 890 eligible top-five positions were recovered by searching within scope. Filtering the first 100 global results recovered 10 of 890. Filtering the first five recovered none. The current build token favors tickets excluded by the scope, so the second pass tests how strongly the comparison depends on that choice. The test fails on a different ID, score or position. Run `node --test history.test.mjs` for scope boundaries and worker recovery.

Only synthetic samples carry deployment metadata. Custom text cannot select a deployment. Build numbers establish ordering for this exercise. IDF is fitted on the full snapshot and the renderer repeats every symptom in each build. These counts measure filtered retrieval. They cannot establish when a bug first appeared. The environment filter is a search preference and does not enforce access permissions.

[Elastic on filtering after retrieval](https://www.elastic.co/search-labs/blog/knn-filter-post-filtering) and [OpenSearch on filtering vector results](https://docs.opensearch.org/latest/vector-search/filter-search-knn/index/) explain why a global candidate list can leave too few eligible results.

## Inspect a missing ticket

For report 101, choose **Text shortcut** and scroll to **What the text shortcut missed**. Select **Rank 3 · #15269**. The strip switches to the indexed results, focuses the third thumbnail and opens that ticket beside the original screenshot. Ticket #5080 is the other omission at rank four. Both had higher blended scores than the last two returned by the shortcut. These comparisons measure disagreement with exhaustive search. Only one ticket has a relevance label.

A worker can return valid scores and still leave out a winner. In a [48-ticket test](recovery.test.mjs), worker four drops ticket 39 from both its index and scan replies. Both rankings start with ticket 25. A second check using the saved vectors puts ticket 39 back in first place.

The [independent check](demo/audit.mjs) recomputes each proposed score before trusting the cutoff. It then reads every remaining vector outside the workers. For text similarity t and weight w, a ticket can score at most (1 − w)t + w because image similarity is capped at one. If this bound falls below the current fifth score, the check skips the image dot product. It evaluates ties because a lower ID can still win. Each better candidate raises or preserves the cutoff. The resulting five tickets are compared against the proposed IDs to identify omissions.

This is a linear pass over the snapshot and adds work on the browser's main thread. Image-only queries lose the pruning benefit. The check shares vectorization and model weights with search. It cannot catch a faulty encoder or a ticket missing from the original snapshot. The sample comparison runs it automatically and hides results if the index or full scan disagrees. For typed queries and the CLI, verification is optional.

[OpenSearch on candidate depth](https://docs.opensearch.org/3.10/vector-search/ai-search/hybrid-search/pagination/) describes how an early cutoff changes the candidates available for ranking. [Elastic on MAXSCORE](https://www.elastic.co/search-labs/blog/more-skipping-with-bm-maxscore) explains how upper bounds can safely avoid scoring work.

## Move between archives

On the served demo, try [the stale screenshot](http://127.0.0.1:8000/index.html#report=243). Follow the link to inspect the same example against 30,000 tickets, then use **Original demo** to go back. Only the synthetic sample ID travels between views. The report retains its screenshot and attachment label. The larger archive adds deployment context, so the numerical rank can change.

[Desktop](review.png) and [phone](phone.png) previews show the standalone file at 1280 × 900 and 390 × 932. Run `python3 preview.py` from the project directory with Google Chrome on PATH as `google-chrome` to refresh both images. The capture waits for the worker results and checks the five thumbnails before saving.

## Inspect the screenshots

The left screen belongs to the report. Select a thumbnail or use the left and right arrow keys to switch the ticket on the right. Toggle **Text shortcut** to see which matches the shortlist substitutes. Expand **Search evidence** for the ranking table and worker activity.

**Highlight changes** marks pixels where the absolute brightness difference meets the selected threshold, from 1 to 255. The count covers all 3,072 original pixels before pooling. A small shift can mark many pixels. The overlay is a visual aid and never enters the search score. Without an attachment only the ticket screenshot is available.

## Search a report of your own

Type `mobile north build120 Inventory loading bars never finish` and choose **Find tickets**. The first result should be **#11121**. Try removing the build number to see how ties change the result. Text is processed in the tab. Use synthetic descriptions only.

A custom search asks each worker for its indexed top five and skips both the exhaustive scan and the shortlist. **Verify top five** runs a full scan through the workers and compares both rankings with the independent check. Each ID, score and position must match. Editing the text discards the check. A matching scan confirms ranking consistency. A custom description has no relevance label.

Optionally attach the selected sample's screenshot. Report 101 has a screenshot. Reports without one fall back to text. If the text contains no indexed terms and there is no usable image, the demo requests a different description. Clear the text to return to the original labeled comparison.

Node 22 can run the same index directly. The second command runs the additional check.

```sh
node search.mjs "mobile north build120 Inventory loading bars never finish"
node search.mjs --verify "mobile north build120 Inventory loading bars never finish"
```

The JSON result includes the archive size, scored and skipped counts, and five ranked tickets. The `verified` field is null until requested. With `--verify`, the `audit` object reports the number checked and any missing winners. Failed checks and invalid input return a nonzero exit code.

## Lose one search worker

For a standalone walkthrough, save the raw [FrameFind-Scale.html](FrameFind-Scale.html) file and open it in a current browser with JavaScript and Web Workers enabled. It includes the encoder, index, fixtures and worker code. The page blocks network requests. Regenerate it with `node bundle-scale.mjs`.

1. Start with 30,000 tickets and keep the five ranked ticket IDs visible.
2. Set **Worker 2** to **Stop once** and run search. The coordinator terminates that worker after dispatch. A replacement receives 7,500 ticket vectors, then the same read-only query. Compare the five IDs with the first run.
3. Select **Stop twice** to terminate the replacement too. No partial ranking appears. Choose **Normal** and run again to load a fresh snapshot.

The [coordinator](demo/pool.mjs) retains an independent copy of the vectors and clones each query before dispatch. A worker slot accepts replies only from its current instance. An old message or exit callback cannot overwrite a replacement. The request number rejects stale replies from an active worker.

Recovery has one retry across the entire query. A reported failure can trigger it immediately. At half of the 20-second deadline a single silent worker can also trigger recovery. The original deadline stays in effect. Cancellation, initial loading errors and malformed replies stop the run. A late response from a retired worker is ignored.

The [failure matrix](recovery.test.mjs) compares the same workload with recovery disabled and enabled. It terminates each Node worker in turn after dispatch, discards in-flight messages and waits for its exit. The browser control reports its own deliberate termination because Web Workers lack a Node-style exit event. Additional tests cover cancellation, stale messages, timeouts, bad acknowledgements and mutations of caller-owned inputs.

### Check what each worker returned

In a 48-ticket fixture with four workers, both ticket 48 and nonexistent ticket 52 route to worker zero. Checking the remainder alone allowed 52 through. The coordinator now looks up every returned ID in the retained snapshot and recomputes its score before merging. For the text shortlist it checks both the text score and the blended score. Any difference ends the query without a retry.

The lookup map adds one reference per ticket and reuses the saved vectors. At four workers and five results per worker, an indexed search rechecks up to 20 scores. The comparison rechecks up to 120 with a shortlist depth of 20. The visited counter measures worker scoring only. The round-trip timer includes these checks. They catch corrupt IDs and scores but cannot detect an omitted better match. The independent check above tests for omissions separately.

Recovery costs one extra snapshot in coordinator memory. It only handles an isolated worker loss on the same machine. Losing the browser tab discards the entire in-memory archive. These replays are safe because search cannot mutate tickets.

See [Node worker events](https://nodejs.org/api/worker_threads.html) and [the HTML worker standard](https://html.spec.whatwg.org/multipage/workers.html).

## Reproduce the comparison

Use Node 22. No package installation, model download or API key is required.

```sh
node scale-benchmark.mjs
node worker-benchmark.mjs
node --test scale.test.mjs recovery.test.mjs search.test.mjs pixel.test.mjs
./verify.sh
```

The benchmark trains the existing encoder, builds one fixed archive and runs the same 180 held-out descriptions against three methods. GitHub Actions also runs the original suite and tests real Web Workers in Chrome at 360 and 1180 pixels. The browser and Node use the same [worker handler](demo/engine.mjs).

| Search method | Matches to full top five | Labeled ticket first |
| --- | ---: | ---: |
| Exhaustive scan | 900/900 | 147/180 |
| Bounded tree | 900/900 | 147/180 |
| Top 20 by text, then rerank | 635/900 | 147/180 |

The tree matched the scan on every ticket ID, score and rank. Shortlist overlap counts IDs regardless of position. The shortcut lost 265 of 900 neighbors even though it matched every first result. Only one ticket per query is labeled, so lost neighbors measure disagreement with exhaustive retrieval. Their relevance is unknown.

The index scored 1,460,983 of 5,400,000 possible ticket pairs plus 383,176 block bounds. A separate stress run increases image weight to 80% and cuts the text shortlist to five. It tests when the first result changes. The benchmark fails on any tree disagreement or if the default run scores over half the archive.

## What the index guarantees

1. [Build features](demo/market.mjs) from 1,000 combinations of client, region and build. Each has five screens and six symptoms. Randomize ticket order, generate separate screenshot bytes and fit one binary TF-IDF vocabulary before distributing tickets. Worker-local IDF would make scores incomparable. Training uses 480 original synthetic training images. The image weight is frozen from the original validation experiment.
2. [Partition](demo/pool.mjs) by ticket number across four workers. Each builds a binary tree over normalized text and 16 nonnegative image features. Split the widest coordinate near its midpoint. If one side gets under 10% of the rows, split at the median instead. Identical vectors share a leaf.
3. [Search](demo/tree.mjs) the more promising child first. A block stores the maximum in each dimension. Multiplying by nonnegative query coordinates and summing gives an upper bound on each dot product. Clipping each channel at one and taking a nonnegative weighted sum preserve that bound. Skip only if the bound is strictly below the current kth score. A tie could still win by ID. Missing screenshots use text alone.
4. Merge the four ordered lists. A ticket outside its shard's first five already has five tickets ahead of it globally. The same argument applies to the text shortlist before reranking. The shortcut still scans every text vector and reranks up to four local shortlists before selecting the global text finalists. Every partition must contribute exactly one valid reply before any ranking appears.

## Cost and limits

The index trades build time and memory for fewer scored pairs. With d features and n tickets, dense ticket storage costs O(nd). Each tree node adds d maxima. A query can still visit every leaf. The original scale benchmark includes local top-k maintenance over four partitions in sequence, excludes feature preparation, transport and global merge, and rotates method order after ten warm-ups. The labeled browser replay executes all three paths. Its combined latency is unsuitable for estimating an individual method.

[The worker benchmark](worker-benchmark.mjs) measures the round trip for an isolated index search versus an isolated full scan. Both reuse the same four Node workers, with one outstanding query at a time. After ten warm-up pairs, alternate which method goes first for each of 180 reports. Include vectorization, dispatch, communication, validation and merging. Report one-time setup separately. The test fails on any difference between rankings. Timing varies by host and excludes network and screen rendering. The browser's custom search timer starts after vectorization.

[OpenSearch benchmark definitions](https://docs.opensearch.org/latest/benchmark/user-guide/concepts/) and [Elastic's profiling notes](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-profile) explain why execution time inside a worker cannot establish caller latency.

These fixtures repeat layouts, use a small vocabulary and always include the answer. The original 30-ticket experiment has different text statistics, so its accuracy cannot establish improvement on this workload. The four workers share one machine and the index is read-only. This demo does not handle live ingestion, negative embedding coordinates or cross-host failures.

[OpenSearch hybrid query documentation](https://docs.opensearch.org/latest/query-dsl/compound/hybrid/) describes the effect of per-shard candidate depth. [Elastic's 2019 article on Block-Max WAND](https://www.elastic.co/blog/faster-retrieval-of-top-hits-in-elasticsearch-with-block-max-wand) explains safe pruning with score bounds. This implementation uses a feature tree and a weighted cosine score. It reuses FrameFind's own renderer, fixtures and encoder.
