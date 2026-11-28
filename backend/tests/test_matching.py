import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "functions" / "attendance"))

from matching import (  # noqa: E402
    EMBEDDING_DIM,
    find_best_match,
    pack_embedding,
    similarity_score,
    unpack_embedding,
    validate_embedding,
)


def make_vec(val=0.0, offset=0.0, index=0):
    vec = [val] * EMBEDDING_DIM
    vec[index] = val + offset
    return vec


class MatchingTests(unittest.TestCase):
    def test_exact_match_score_is_one(self):
        v = make_vec(0.1)
        self.assertAlmostEqual(similarity_score(v, v), 1.0, places=6)

    def test_score_formula_and_clamp(self):
        # d = 25 * 4 = 100 -> sqrt(d) = 10 -> (1 - 0.1 - 0.2) / 0.6 = 0.7 / 0.6 -> clamped to 1.0
        a = make_vec(0.0)
        b = make_vec(0.0, offset=2.0, index=0)
        self.assertAlmostEqual(similarity_score(a, b), 1.0, places=6)

        # d = 25 * 400 = 10000 -> sqrt(d) = 100 -> (1 - 1 - 0.2) / 0.6 < 0 -> clamped to 0.0
        far = make_vec(0.0, offset=20.0, index=0)
        self.assertEqual(similarity_score(a, far), 0.0)

        # d = 25 * (sqrt(12)^2) = 300 -> sqrt(d) = 17.3205 -> in (0, 1)
        mid_offset = math.sqrt(36.0)  # d = 25 * 36 = 900 -> sqrt(d) = 30 -> (1 - 0.3 - 0.2)/0.6 = 5/6
        mid = make_vec(0.0, offset=mid_offset, index=0)
        self.assertAlmostEqual(similarity_score(a, mid), 5.0 / 6.0, places=6)

    def test_uses_best_sample_per_employee(self):
        probe = make_vec(0.0)
        emp = {
            "id": "e1",
            "name": "Alice",
            "employeeCode": "A01",
            "samples": [
                make_vec(0.0, offset=20.0),  # 0.0
                make_vec(0.0, offset=0.0),   # 1.0
                make_vec(0.0, offset=15.0),  # 0.0833
            ],
        }
        match = find_best_match(probe, [emp])
        self.assertIsNotNone(match)
        self.assertEqual(match["id"], "e1")
        self.assertAlmostEqual(match["score"], 1.0, places=6)

    def test_rejects_when_below_threshold(self):
        probe = make_vec(0.0)
        # Need score < 0.75: (1 - sqrt(d)/100 - 0.2)/0.6 = 0.75 -> sqrt(d) = 35 -> d = 1225 -> offset = 7.0
        # Use offset = 8.0 -> sqrt(d) = 40 -> score = (1 - 0.4 - 0.2)/0.6 = 0.6667
        emp = {
            "id": "e1",
            "name": "Alice",
            "employeeCode": "A01",
            "samples": [make_vec(0.0, offset=8.0)],
        }
        self.assertIsNone(find_best_match(probe, [emp]))

    def test_rejects_when_margin_too_small(self):
        probe = make_vec(0.0)
        # score1 = 1.0 (offset 0), score2 = 1.0 (offset 0) -> margin 0 < 0.05
        e1 = {"id": "e1", "name": "Alice", "employeeCode": "A01", "samples": [make_vec(0.0)]}
        e2 = {"id": "e2", "name": "Bob", "employeeCode": "B02", "samples": [make_vec(0.0)]}
        self.assertIsNone(find_best_match(probe, [e1, e2]))

    def test_accepts_when_threshold_and_margin_met(self):
        probe = make_vec(0.0)
        e1 = {"id": "e1", "name": "Alice", "employeeCode": "A01", "samples": [make_vec(0.0)]}
        e2 = {"id": "e2", "name": "Bob", "employeeCode": "B02", "samples": [make_vec(0.0, offset=8.0)]}
        match = find_best_match(probe, [e1, e2])
        self.assertIsNotNone(match)
        self.assertEqual(match["id"], "e1")

    def test_pack_unpack_roundtrip_and_validation(self):
        vec = [float(i) * 0.001 for i in range(EMBEDDING_DIM)]
        self.assertTrue(validate_embedding(vec))
        self.assertFalse(validate_embedding([0.0] * 10))
        self.assertFalse(validate_embedding([True] * EMBEDDING_DIM))
        blob = pack_embedding(vec)
        self.assertEqual(len(blob), EMBEDDING_DIM * 4)
        unpacked = unpack_embedding(blob)
        self.assertEqual(len(unpacked), EMBEDDING_DIM)
        self.assertAlmostEqual(unpacked[500], vec[500], places=5)


if __name__ == "__main__":
    unittest.main()

