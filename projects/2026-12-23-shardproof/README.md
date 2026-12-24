# Shardproof

Shardproof trains a neural network, interrupts it at optimizer step 97 and
checks whether a sharded checkpoint can resume after the worker count changes.
The study keeps the data cursor, momentum buffers, model values and training
history together. A manifest commits the complete file set with byte counts,
tensor ranges and SHA-256 digests.

[Open the training notebook](https://mekala27-45.github.io/engineering-lab/2026-12-23-shardproof/)

## Run it

```bash
./verify.sh
```

The command needs Python 3.12+, Node 22+ and Chrome or Chromium. It installs
nothing and completes on a CPU. Run the numerical study alone with
`python3 study.py`.

## What it demonstrates

The implementation trains a two-layer neural network from scratch on 1,200
synthetic nonlinear examples and evaluates on a separate 400-example holdout.
Each optimizer step computes local gradients on uneven worker batches. The
correct reducer weights those gradients by the number of examples. A naive
baseline gives every worker equal weight.

At step 97, the checkpoint writes three storage shards plus trainer state into
a staging directory. The manifest is written last and the directory is moved
into place as one committed generation. Resume uses two workers, showing that
storage sharding and training topology are independent.

The loader refuses missing shards, changed bytes, extra files, interrupted
saves, unsafe paths, invalid layouts and non-finite values. It never repairs or
deletes the evidence automatically.

Checksums alone are insufficient: a structurally invalid payload can still
have a matching digest. The loader also checks exact shard filenames and
ranges, model and optimizer tensor shapes, configuration, optimizer-step
history and plausible cursor bounds. Duplicate JSON object keys are rejected.
A `.partial-*` directory is never considered a committed generation, even
if its manifest is complete. The same metadata contract is checked before
writing a new generation.

## Acceptance criteria and observed results

All numbers below come from `demo/results.json` and are regenerated during
verification.

| Check | Required | Observed |
| --- | ---: | ---: |
| Verified resume matches uninterrupted model | Exact SHA-256 | Exact |
| Crash and topology matrix | 25/25 exact | 25/25 exact |
| Damaged generations held | 4/4 | 4/4 |
| Verified holdout | Report numerator | 340/400 |
| Model-only holdout | Report numerator | 323/400 |
| Sample-weighted reducer | Compare with rank mean | 340/400 vs 339/400 |

The model-only restart retains weights while losing momentum and the data
cursor. Its final parameter vector is 0.36833301 L2 away from the uninterrupted
run. Verified recovery produces the same model digest, loss and 340/400
holdout result as the reference.

The test suite covers happy paths, malformed manifests, missing and additional
files, byte changes, interrupted staging, immutable generations, non-finite
values, uneven reductions, deterministic data, backward step requests and all
published result denominators. Browser checks exercise recovery selection,
the step scrubber, four fault injections and the evidence table at 360 and
1280 pixels.

The checkpoint regression suite also rehashes ten invalid trainer metadata
variants, exercises seven malformed shard/manifest cases and runs a child
process that exits immediately before the atomic rename. The prior generation
must remain readable and the completed staging directory must be rejected.

## Architecture

1. `trainer.py` owns deterministic data generation, forward and backward
   passes, momentum SGD, uneven worker partitions and gradient reduction.
2. `checkpoint.py` shards model and optimizer values, commits a manifest and
   verifies a generation before returning state.
3. `study.py` runs the reference, verified and model-only paths plus 25 crash
   and topology combinations.
4. `demo/` presents the generated evidence as a responsive training notebook.

## Design tradeoff

Validation reads and hashes the entire generation before training resumes.
That gives a clear all-or-nothing boundary and catches accidental damage, but
adds recovery latency and local I/O. A production system would stream hashes,
authenticate the manifest and coordinate storage durability across machines.

## Limits

This is a bounded CPU simulation with a small network. It does not measure GPU
collective, object-store or multi-node performance. Exact equality is scoped
to this Python implementation and runtime. SHA-256 detects changed local
bytes, but the manifest is not signed and cannot prove who created it. The
synthetic data does not estimate production model quality. Cursor validation
checks plausibility, not the identity or size of the original training data.
The process-exit test does not simulate storage-level power loss, and the
filesystem protocol is intended for one writer per generation.

## Sources

- [PyTorch Distributed Checkpoint](https://docs.pytorch.org/docs/stable/distributed.checkpoint.html)
  describes parallel checkpoint files and load-time resharding.
- [PyTorch DistributedDataParallel](https://docs.pytorch.org/docs/main/generated/torch.nn.parallel.DistributedDataParallel.html)
  documents gradient averaging and the behavior of uneven inputs.
- [PyTorch reproducibility](https://docs.pytorch.org/docs/stable/notes/randomness.html)
  explains the scope and cost of deterministic execution.
- [MLPerf Storage checkpointing workload](https://mlcommons.org/2025/08/storage-2-checkpointing/)
  motivates complete checkpoint save and load behavior at training scale.
- [Python JSON decoder](https://docs.python.org/3/library/json.html) documents
  duplicate keys and non-standard numeric constants.
- [PyTorch checkpoint tutorial](https://docs.pytorch.org/tutorials/beginner/saving_loading_models.html)
  explains why a training restart needs optimizer and other training state.

All fixtures are generated locally. The project contains no model download,
external dataset, account data or service credential.
