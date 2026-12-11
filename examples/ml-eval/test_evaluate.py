"""Tests for evaluate.py. Run: python -m unittest test_evaluate.py (uses data/Iris.csv unless DATASET is set)."""

import json
import os
import tempfile
import unittest

import evaluate

HERE = os.path.dirname(os.path.abspath(__file__))
DATASET = os.environ.get("DATASET", os.path.join(HERE, "data", "Iris.csv"))


def write(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)


@unittest.skipUnless(os.path.exists(DATASET), "dataset not present")
class EvaluateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        with open(os.path.join(HERE, "model.json"), encoding="utf-8") as f:
            self.model = json.load(f)
        with open(os.path.join(HERE, "claim.json"), encoding="utf-8") as f:
            self.claim = json.load(f)

    def tearDown(self):
        self.tmp.cleanup()

    def run_check(self, model, claim):
        m = os.path.join(self.tmp.name, "model.json")
        c = os.path.join(self.tmp.name, "claim.json")
        out = os.path.join(self.tmp.name, "result.json")
        write(m, model)
        write(c, claim)
        return evaluate.main([DATASET, m, c, out]), out

    def test_published_claim_holds(self):
        code, out = self.run_check(self.model, self.claim)
        self.assertEqual(code, 0)
        with open(out, encoding="utf-8") as f:
            result = json.load(f)
        self.assertTrue(result["claim_holds"])
        self.assertEqual(result["measured"], self.claim["value"])

    def test_weaker_model_fails_the_same_claim(self):
        weak = dict(self.model, weights=[[0.0] * 4 for _ in range(3)], bias=[0.0, 0.0, 0.0])
        code, _ = self.run_check(weak, self.claim)
        self.assertEqual(code, 1)

    def test_lower_claim_still_holds(self):
        code, _ = self.run_check(self.model, dict(self.claim, value=0.9))
        self.assertEqual(code, 0)

    def test_wrong_metric_is_bad_input(self):
        code, _ = self.run_check(self.model, dict(self.claim, metric="f1"))
        self.assertEqual(code, 2)

    def test_wrong_labels_are_bad_input(self):
        code, _ = self.run_check(dict(self.model, labels=["a", "b", "c"]), self.claim)
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
