# CueTrace

[Review the example](https://mekala27-45.github.io/engineering-lab/2026-12-26-cuetrace/)

A subtitle reviewer needs to distinguish a wrong platform number from a correct sentence appearing late. Paste a human reference and a machine-generated WebVTT excerpt, inspect individual edits, and move the tolerance slider. Next issue skips clean matches. Editing either track invalidates the previous export.

## Reproduce

Run `node --test test.mjs` with Node 22 or newer. Serve the demo with
`python -m http.server 8000 --bind 127.0.0.1 --directory demo` and open http://127.0.0.1:8000/.
No packages, keys or inference service are needed. The JSON export contains normalized words and cue positions. Treat it like the source transcript.

## Station announcement

The synthetic track changes seven to eleven, skips north and inserts paper. Three edits over 16 reference words give 18.75% WER. Of 14 aligned matches, six start 100 ms later, three 150 ms later and five 800 ms later. The median is +150 ms. At a 500 ms tolerance the queue contains eight items. At 800 ms it contains three.

## Method and boundaries

- Normalize to NFC, lowercase, keep letters, numbers, combining marks and internal apostrophes. Punctuation is ignored. This tokenizer is intended for space-separated languages. Numerals and spelled numbers remain distinct.
- Minimize word substitutions, deletions and insertions globally. Two rolling score rows and one byte of traceback per cell keep memory bounded. The time and traceback space are O(reference words × candidate words). Tests compare every pair of binary strings of length zero through five against a recursive oracle.
- Prefer diagonal steps, then deletions, then insertions for ties. Repeated words can have ambiguous timing. Exact matches contribute one signed candidate minus reference cue-start difference each. A long cue therefore carries more weight. This measures caption placement, not audio latency or word timestamps.
- Plain WebVTT only, up to 400 cues and 1,600 words per track. Use short excerpts. The tool does not transcribe audio, infer speaker identities or certify accessibility.
