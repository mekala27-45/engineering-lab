"""Deterministic synthetic predictive-maintenance experiment.

Train three real logistic regressions, holding out later assets. Compare the
same models off-line and with the features actually available at inference.
"""
from dataclasses import asdict
from pathlib import Path
import argparse
import math
import random
import sys

from history import FEATURES, POLICIES, TTL, History, Reading, write_json

SEED = 61453
TRAIN = 800
TOTAL = 1200


def sigmoid(z):
    return 1 / (1 + math.exp(-max(-40, min(40, z))))


def fixture(total=TOTAL):
    rng = random.Random(SEED)
    cases = []
    readings = []
    for i in range(total):
        asset = f"P-{i+1:04}"
        decision = 100 + i * 24
        stress = rng.uniform(-2, 2)
        label = int(rng.random() < sigmoid(-0.45 + 1.35 * stress))
        cases.append({"asset": asset, "decision": decision, "label": label, "label_at": decision+6})
        for j, feature in enumerate(FEATURES):
            # Sensor readings imperfectly predict the next six hours.
            center = 48 + 8 * stress * (1 if j == 0 else .75)
            def noise(width, mean=center):
                return round(max(0, min(100, mean+rng.gauss(0, width))), 2)
            def add(suffix, measured, recorded, value):
                readings.append(Reading(f"{asset}-{feature}-{suffix}", asset, feature,
                                        decision+measured, decision+recorded, value))
            if rng.random() > .14:
                add("old", -8, -7, noise(13))
            else:
                add("stale", -16, -15, noise(13))
            # Some measurements are not available to the production model yet.
            if rng.random() > .10:
                delay = rng.choice([-1, -1, 0, 1, 3])
                add("raw", -2, delay, noise(12))
                if rng.random() < .12:
                    # Retraction supersedes the raw version, but may itself arrive late.
                    add("withdrawn", -2, max(delay+1, 0), None)
            # Post-outcome inspection reinterprets old readings. A warehouse
            # that versions only event time will inadvertently learn the label.
            if rng.random() < .74:
                add("inspection", -2, 8, noise(10, 25+50*label))
            if rng.random() < .85:
                add("post", 5, 7, noise(9, 24+52*label))
    rng.shuffle(readings)
    return cases, readings


def vector(rows):
    features = [1.0]
    for field in FEATURES:
        row = rows[field]
        features.extend([(row["value"]-50)/20 if row else 0.0, float(row is None)])
    return features


def predict(weights, rows):
    return sigmoid(sum(w*x for w, x in zip(weights, vector(rows))))


def train(rows, labels):
    if not rows or len(rows) != len(labels):
        raise ValueError("missing training observations")
    x = list(map(vector, rows))
    w = [0.0]*len(x[0])
    # Full batch gradient descent, L2 penalty (intercept excluded).
    for _ in range(250):
        grad = [0.0]*len(w)
        for features, label in zip(x, labels):
            error = sigmoid(sum(a*b for a,b in zip(features,w))) - label
            for j, feature in enumerate(features):
                grad[j] += error*feature
        for j in range(len(w)):
            w[j] -= .2*(grad[j]/len(x) + (.01*w[j] if j else 0))
    return [round(v, 10) for v in w]


def metrics(probabilities, labels):
    n = len(labels)
    assert n and len(probabilities) == n
    tp = tn = fp = fn = 0
    loss = brier = 0.0
    for p, y in zip(probabilities, labels):
        pred = p >= .5
        tp += pred and y == 1
        tn += not pred and y == 0
        fp += pred and y == 0
        fn += not pred and y == 1
        loss -= math.log(max(1e-15, p if y else 1-p))
        brier += (p-y)**2
    return {"n": n, "correct": tp+tn, "tp": tp, "tn": tn, "fp": fp, "fn": fn,
            "accuracy": round((tp+tn)/n, 6), "log_loss": round(loss/n, 6),
            "brier": round(brier/n, 6)}


def evaluate():
    cases, readings = fixture()
    history = History()
    history.append(readings)
    features = {
        policy: [history.audit(c["asset"], c["decision"], policy) for c in cases]
        for policy in POLICIES
    }
    history.close()
    labels = [c["label"] for c in cases]
    weights = {p: train(features[p][:TRAIN], labels[:TRAIN]) for p in POLICIES}
    test = labels[TRAIN:]
    prevalence = sum(labels[:TRAIN])/TRAIN
    results = {}
    for p in POLICIES:
        original = features[p][TRAIN:]
        serving = features["available"][TRAIN:]
        future = sum(r is not None and r["measured"] > c["decision"]
                     for rows,c in zip(original,cases[TRAIN:]) for r in rows.values())
        late = sum(r is not None and r["measured"] <= c["decision"] < r["recorded"]
                   for rows,c in zip(original,cases[TRAIN:]) for r in rows.values())
        changed = sum((a[f] or {}).get("id") != (b[f] or {}).get("id")
                      for a,b in zip(original,serving) for f in FEATURES)
        missing = sum(r is None for rows in original for r in rows.values())
        results[p] = {
            "offline": metrics([predict(weights[p],rows) for rows in original],test),
            "serving": metrics([predict(weights[p],rows) for rows in serving],test),
            "future": future, "late": late, "changed": changed, "missing": missing
        }
    report = {
        "seed": SEED, "train": TRAIN, "holdout": TOTAL-TRAIN,
        "train_positive": sum(labels[:TRAIN]), "holdout_positive": sum(test),
        "readings": len(readings), "ttl": TTL, "weights": weights, "results": results,
        "prevalence_baseline": metrics([prevalence]*len(test),test),
    }
    return report, cases, readings, features


def bundle(report, cases, readings):
    # First twelve chronological holdout assets, no selection by result.
    keys = {c["asset"] for c in cases[TRAIN:TRAIN+12]}
    return {"report": report, "cases": cases[TRAIN:TRAIN+12],
            "readings": sorted([asdict(r) for r in readings if r.asset in keys],
                             key=lambda r:(r["asset"],r["feature"],r["measured"],r["recorded"]))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["demo","bundle","parity","write"])
    args = parser.parse_args()
    report,cases,readings,features = evaluate()
    if args.command == "demo":
        sys.stdout.write(write_json(report))
    elif args.command == "bundle":
        sys.stdout.write(write_json(bundle(report,cases,readings)))
    elif args.command == "write":
        Path("demo/evidence.json").write_text(write_json(bundle(report,cases,readings)))
    else:
        sys.stdout.write(write_json({"cases":cases,"readings":[asdict(r) for r in readings],
                                     "features":features,"weights":report["weights"],
                                     "probabilities":{p:[predict(report["weights"][p],r) for r in features[p]]
                                                      for p in POLICIES}}))


if __name__ == "__main__":
    main()
