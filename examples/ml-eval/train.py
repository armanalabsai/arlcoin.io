"""Train the example model: softmax regression on the Iris dataset, standard library only.

This is the provider's side. It writes model.json (the weights) and claim.json
(the accuracy the provider says the model reaches on the held-out rows).
Validators never run this file; they run eval.py on the published model.

    python train.py Iris.csv
"""

import json
import math
import sys

from evaluate import FEATURES, LABELS, load_rows, split

EPOCHS = 400
LEARNING_RATE = 0.1


def train(rows):
    train_rows, _ = split(rows)
    columns = list(zip(*[r["x"] for r in train_rows]))
    mean = [sum(c) / len(c) for c in columns]
    std = [math.sqrt(sum((v - m) ** 2 for v in c) / len(c)) for c, m in zip(columns, mean)]

    def norm(x):
        return [(v - m) / s for v, m, s in zip(x, mean, std)]

    weights = [[0.0] * len(FEATURES) for _ in LABELS]
    bias = [0.0] * len(LABELS)
    for _ in range(EPOCHS):
        for row in train_rows:
            x = norm(row["x"])
            scores = [sum(w * v for w, v in zip(wk, x)) + b for wk, b in zip(weights, bias)]
            top = max(scores)
            exps = [math.exp(s - top) for s in scores]
            total = sum(exps)
            for k, label in enumerate(LABELS):
                grad = exps[k] / total - (1.0 if row["y"] == label else 0.0)
                bias[k] -= LEARNING_RATE * grad
                for j in range(len(FEATURES)):
                    weights[k][j] -= LEARNING_RATE * grad * x[j]
    return {
        "version": "arl-ml-eval-model/1",
        "features": FEATURES,
        "labels": LABELS,
        "mean": [round(v, 6) for v in mean],
        "std": [round(v, 6) for v in std],
        "weights": [[round(v, 6) for v in wk] for wk in weights],
        "bias": [round(v, 6) for v in bias],
    }


def main(path):
    from evaluate import accuracy

    rows = load_rows(path)
    model = train(rows)
    with open("model.json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(model, f, indent=2)
        f.write("\n")
    acc = accuracy(model, rows)
    claim = {"version": "arl-ml-eval-claim/1", "metric": "accuracy", "split": "test", "value": acc}
    with open("claim.json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(claim, f, indent=2)
        f.write("\n")
    print(f"test accuracy {acc}")


if __name__ == "__main__":
    main(sys.argv[1])
