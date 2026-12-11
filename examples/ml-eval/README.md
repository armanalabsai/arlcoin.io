# Verified ML evaluation

A model provider says "my model reaches this accuracy". Before a buyer pays for
the model, or before an agent pays for an evaluation run, ARL validators run the
evaluation again on a pinned dataset and a pinned container, and sign the
result. The payment is released only when the measured accuracy is at least the
claimed one.

The example is small on purpose, so anyone can rerun it on a laptop:

| Piece | What it is |
| --- | --- |
| Dataset | Iris (CC0), pinned to a Hugging Face commit: `scikit-learn/iris@0bda0ce`, `Iris.csv`, sha256 `600ac44f…4c55` |
| Split | every fifth row (`Id % 5 == 0`) is held out: 30 test rows |
| Model | softmax regression, `model.json` (trained with `train.py`, standard library only) |
| Claim | `claim.json`: accuracy on the test split |
| Check | `evaluate.py`: recomputes accuracy, compares it with the claim, writes `result.json` with the sha256 of dataset, model and claim |

`evaluate.py` exits 0 when the claim holds, 1 when the model does not reach the
claimed accuracy, and 2 on malformed input. A validator signs that exit code and
`result.json`, so a buyer or an agent can see exactly which model, which data and
which number were checked.

## Run it

```sh
python evaluate.py data/Iris.csv model.json claim.json result.json
DATASET=data/Iris.csv python -m unittest test_evaluate.py
```

`data/Iris.csv` is a byte-for-byte copy of the Hugging Face file (same sha256),
kept here so a validator needs no network beyond the repository. To check it:

```sh
curl -sL https://huggingface.co/datasets/scikit-learn/iris/resolve/0bda0ce801be0fa2f464ff845a9d5ceae99aad7d/Iris.csv | sha256sum
```

The tests cover the published claim, a weaker model against the same claim
(rejected), a lower claim (accepted) and malformed claims and models.

## As an ARL job

The re-execution spec pins the python image by digest and takes this folder,
dataset included, from the repository at a fixed commit. It runs with no
network:

```sh
python -I evaluate.py data/Iris.csv model.json claim.json /out/result.json
```

Any model with a fixed input format and a deterministic evaluation fits the same
shape: swap the dataset, the model loader and the metric, keep the pinning and
the claim check. For larger models, the same spec runs a pinned inference image
on a pinned sample of the test set.
