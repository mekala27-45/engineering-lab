import math
import unittest

from trainer import (Config, dataset, evaluate, initial_state, parameter_vector,
                     partitions, reduce_gradients, train_to)


class TrainerTests(unittest.TestCase):
    def test_dataset_is_separate_and_reproducible(self):
        train, holdout = dataset()
        self.assertEqual((len(train), len(holdout)), (1200, 400))
        self.assertEqual((train, holdout), dataset())
        self.assertFalse(set(train) & set(holdout))

    def test_partition_preserves_every_example_once(self):
        rows = list(range(31))
        chunks = partitions(rows, 4)
        self.assertEqual([item for chunk in chunks for item in chunk], rows)
        self.assertEqual(len(chunks), 4)
        self.assertGreater(max(map(len, chunks)), min(map(len, chunks)))
        with self.assertRaises(ValueError):
            partitions(rows, 0)
        with self.assertRaises(ValueError):
            partitions(rows, 32)

    def test_weighted_reduction_counts_examples(self):
        first = ({name: [2.0] for name in ("w1", "b1", "w2", "b2")}, 3.0, 9)
        second = ({name: [10.0] for name in ("w1", "b1", "w2", "b2")}, 7.0, 1)
        weighted, loss = reduce_gradients([first, second], "weighted")
        naive, _ = reduce_gradients([first, second], "rank_mean")
        self.assertAlmostEqual(weighted["w1"][0], 2.8)
        self.assertAlmostEqual(loss, 3.4)
        self.assertEqual(naive["w1"][0], 6.0)
        with self.assertRaises(ValueError):
            reduce_gradients([first], "sum")

    def test_training_is_real_and_improves_holdout_loss(self):
        train, holdout = dataset()
        state = initial_state(Config(seed=271828))
        before = evaluate(state, holdout)
        train_to(state, train, 240, workers=3)
        after = evaluate(state, holdout)
        self.assertLess(after["loss"], before["loss"])
        self.assertGreaterEqual(after["correct"], 330)
        self.assertEqual(len(state["history"]), 240)
        self.assertTrue(all(math.isfinite(value) for value in parameter_vector(state)))

    def test_absolute_target_cannot_move_backwards(self):
        train, _ = dataset()
        state = train_to(initial_state(), train, 2)
        with self.assertRaises(ValueError):
            train_to(state, train, 1)


if __name__ == "__main__":
    unittest.main()
