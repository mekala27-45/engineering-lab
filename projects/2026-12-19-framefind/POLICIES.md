# When should FrameFind suggest a duplicate?

An issue tracker can always return a first result, even for a new bug. Would asking for a clear lead over the runner-up make the suggestions more useful?

At the 5% validation limit, the combined rule found **four more correct matches and made 18 more mistakes**. I would start with the score cutoff for a queue where reviewers need to check every suggestion. The trade-off changes with the cost of missing a duplicate.

## Try a report

Run this from the project directory with Node 22 or newer.

```sh
node bundle-policies.mjs
```

Open `FrameFind-Policies.html` directly in a browser. The file includes the training data generator, search, and controls. The build refuses to overwrite an existing file. Pass a new output path to build another copy.

Keep the 5% setting and select **Confident mistake**. Compare the suggested ticket with the known match. Then turn on **Show disagreements only** and change the limit. A report stays in the list if the rules make different decisions in either search.

For the modular version, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory demo` and open [the comparison](http://127.0.0.1:8000/policies.html).

## Results

Each row covers the same 360 held-out searches. A wrong ID means the right ticket was available. A suggestion with no match means the right ticket was removed. Both count against precision.

| Validation limit | Rule | Correct | Wrong ID | Suggested with no match | Deferred | Precision |
|---|---|---:|---:|---:|---:|---:|
| Any | Always suggest | 132 | 48 | 180 | 0 | 36.7% |
| 0% | Score | 54 | 0 | 0 | 306 | 100.0% |
| 0% | Score + gap | 66 | 4 | 5 | 285 | 88.0% |
| 5% | Score | 56 | 0 | 9 | 295 | 86.2% |
| 5% | Score + gap | 60 | 11 | 16 | 273 | 69.0% |
| 10% | Score | 56 | 0 | 20 | 284 | 73.7% |
| 10% | Score + gap | 88 | 14 | 19 | 239 | 72.7% |
| 20% | Score | 57 | 0 | 34 | 269 | 62.6% |
| 20% | Score + gap | 95 | 19 | 38 | 208 | 62.5% |

At 5%, at most nine of the 180 validation searches with no match may trigger a suggestion. The cutoff used all nine. The combined rule used eight, then triggered 16 times on the corresponding test searches. The validation limit gives no guarantee on future reports.

## Keep the archive size fixed

The [original benchmark](README.md) searches all 30 tickets. Removing only the known match would also shrink the search space. Here both searches use 29 tickets.

1. Run the same report twice, including the same attachment when available. Remove an unrelated ticket in one search and the target in the other.
2. Rotate the unrelated omission across the six reports per target, using the next six IDs in circular order. Every ticket is excluded six times on each side. Rebuild the vocabulary and term weights once per distinct archive.
3. Keep the original screenshot weight of 40% when an attachment exists. Round the two highest scores to integer millionths before comparing them. Both rules defer on ties. Only the scores reach the decision function.
4. Fit each rule on the 180 validation pairs. Freeze both rules before scoring the 180 test pairs.

**Score cutoff** requires the top score to exceed the first excluded value in the descending list of no-match validation scores. At 5% that is the tenth score, 0.897433.

**Score + gap** fits both thresholds together. It tries 21 score minima from 0 to 1 and 51 lead minima from 0 to 0.50. It maximizes correct suggestions within the limit. Ties favor fewer no-match suggestions, then fewer wrong IDs, then higher lead and score minima. At 5% the winning rule requires a score of at least 0.65 and a lead of at least 0.09. Both thresholds change, so the comparison cannot isolate the effect of the lead alone.

The reports are synthetic. Each pair shares one query and the split uses the same 30 issue types. Half the searches lack a duplicate by design. Precision will change with that mix and with the kinds of reports users submit.

## Reproduce the counts

Run `node --test tests.mjs policies.test.mjs` to check the [saved results](policy-results.json). One test rebuilds every held-out index without the cache and independently counts decisions for both rules at all four limits. Run `./verify.sh` for syntax checks and the Chrome checks when Google Chrome is available. The browser checks exercise the original demo, the comparison and the offline build.
