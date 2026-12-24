import unittest

from study import run_study


class StudyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = run_study()

    def test_verified_resume_matches_uninterrupted_training(self):
        recovery = self.result["recovery"]
        self.assertTrue(self.result["checkpoint"]["exact_resume"])
        self.assertEqual(recovery["verified"], recovery["uninterrupted"])
        self.assertNotEqual(recovery["model_only"]["model_sha256"], recovery["uninterrupted"]["model_sha256"])
        self.assertGreater(recovery["model_only"]["distance_from_reference"], 0.3)

    def test_stress_and_fault_denominators_are_explicit(self):
        checkpoint = self.result["checkpoint"]
        self.assertEqual((checkpoint["stress_exact"], checkpoint["stress_total"]), (25, 25))
        self.assertEqual(len(self.result["faults"]), 4)
        self.assertTrue(all(row["held"] for row in self.result["faults"]))

    def test_held_out_comparison_has_counts(self):
        for result in self.result["reduction"].values():
            self.assertEqual(result["total"], 400)
            self.assertGreaterEqual(result["correct"], 330)

    def test_input_trials_compare_one_control_and_five_changes(self):
        control, *changed = self.result["input_trials"]
        self.assertEqual(control["input"], self.result["training_input"])
        self.assertTrue(control["count_accepts"] and control["resume_accepts"])
        self.assertEqual(control["step_after"], 98)
        self.assertEqual(len(changed), 5)
        self.assertEqual(sum(t["count_accepts"] for t in changed), 4)
        for trial in changed:
            self.assertFalse(trial["resume_accepts"])
            self.assertEqual(trial["step_after"], 97)


if __name__ == "__main__":
    unittest.main()
