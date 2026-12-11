"""Re-run a model evaluation and check the provider's accuracy claim. Standard library only.

ARL validators run this inside a pinned python container, on the pinned dataset
and the published model. It recomputes accuracy on the held-out rows and fails
when the provider's claim is higher than what the model really reaches.

    python evaluate.py <dataset.csv> <model.json> <claim.json> <result.json>

Exit 0 when the claim holds, 1 when it does not, 2 on bad input.
"""

import csv
import hashlib
import json
import math
import sys

FEATURES = ["SepalLengthCm", "SepalWidthCm", "PetalLengthCm", "PetalWidthCm"]
LABELS = ["Iris-setosa", "Iris-versicolor", "Iris-virginica"]


def load_rows(path):
    with open(path, newline="", encoding="utf-8") as f:
        return [
            {"id": int(r["Id"]), "x": [float(r[k]) for k in FEATURES], "y": r["Species"]}
            for r in csv.DictReader(f)
        ]


def split(rows):
    """Fixed split: every fifth row (Id divisible by 5) is held out for testing."""
    test = [r for r in rows if r["id"] % 5 == 0]
    train = [r for r in rows if r["id"] % 5 != 0]
    return train, test


def predict(model, x):
    z = [(v - m) / s for v, m, s in zip(x, model["mean"], model["std"])]
    scores = [sum(w * v for w, v in zip(wk, z)) + b for wk, b in zip(model["weights"], model["bias"])]
    return model["labels"][scores.index(max(scores))]


def accuracy(model, rows):
    _, test = split(rows)
    correct = sum(1 for r in test if predict(model, r["x"]) == r["y"])
    return round(correct / len(test), 4)


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def check(dataset, model_path, claim_path):
    with open(model_path, encoding="utf-8") as f:
        model = json.load(f)
    with open(claim_path, encoding="utf-8") as f:
        claim = json.load(f)
    if model.get("features") != FEATURES or model.get("labels") != LABELS:
        raise ValueError("model features or labels do not match the dataset")
    if claim.get("metric") != "accuracy" or claim.get("split") != "test":
        raise ValueError("only a test-split accuracy claim is supported")
    claimed = float(claim["value"])
    if not math.isfinite(claimed):
        raise ValueError("claim value is not a number")
    measured = accuracy(model, load_rows(dataset))
    return {
        "version": "arl-ml-eval/1",
        "dataset_sha256": sha256(dataset),
        "model_sha256": sha256(model_path),
        "claim_sha256": sha256(claim_path),
        "metric": "accuracy",
        "claimed": claimed,
        "measured": measured,
        "claim_holds": measured >= claimed,
    }


def main(argv):
    if len(argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        result = check(argv[0], argv[1], argv[2])
    except (OSError, ValueError, KeyError) as e:
        print(f"bad input: {e}", file=sys.stderr)
        return 2
    with open(argv[3], "w", encoding="utf-8", newline="\n") as f:
        json.dump(result, f, indent=2, sort_keys=True)
        f.write("\n")
    print(json.dumps(result, sort_keys=True))
    return 0 if result["claim_holds"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
