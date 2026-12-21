from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import tempfile
import unittest
from pathlib import Path
from history import History, Reading, FEATURES, POLICIES
from study import evaluate, fixture, predict, train, vector, metrics, TRAIN


def reading(id, measured, recorded, value, asset="A", feature="vibration"):
    return Reading(id, asset, feature, measured, recorded, value)


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.h = History()

    def tearDown(self):
        self.h.close()

    def test_event_time_alone_leaks_revision(self):
        self.h.append([reading("old", 90, 91, 3), reading("fresh", 98, 99, 25),
                       reading("revision", 98, 108, 87), reading("future", 101, 102, 95)])
        self.assertEqual(self.h.lookup("A",100,"available")["vibration"].id,"fresh")
        self.assertEqual(self.h.lookup("A",100,"event")["vibration"].id,"revision")
        self.assertEqual(self.h.lookup("A",100,"latest")["vibration"].id,"future")

    def test_retracted_latest_falls_back(self):
        self.h.append([reading("base", 89, 90, 0), reading("fresh", 98, 99, 25),
                       reading("withdraw", 98, 100, None), reading("restored", 98, 105, 33)])
        self.assertEqual(self.h.lookup("A",100)["vibration"].id,"base")
        self.assertEqual(self.h.lookup("A",105)["vibration"].id,"restored")
        self.assertIsNone(self.h.lookup("A",118)["vibration"])

    def test_inclusive_cutoff_and_ttl(self):
        self.h.append([reading("exact",88,100,10),reading("heat",100,100,12,feature="heat")])
        self.assertEqual(self.h.lookup("A",100)["vibration"].id,"exact")
        self.assertEqual(self.h.lookup("A",100,ttl=0)["heat"].id,"heat")
        self.assertIsNone(self.h.lookup("A",101)["vibration"])
        self.assertIsNone(self.h.lookup("A",99)["heat"])

    def test_asset_and_feature_isolation(self):
        self.h.append([reading("other",99,99,90,asset="B"), reading("mine",95,96,5,feature="heat")])
        self.assertEqual(self.h.lookup("A",100)["heat"].id,"mine")
        self.assertIsNone(self.h.lookup("A",100)["vibration"])
        self.assertTrue(all(v is None for v in self.h.lookup("none",100).values()))

    def test_replays_and_atomic_rollback(self):
        initial = reading("base",90,91,10)
        self.assertEqual(self.h.append([initial,initial]),1)
        self.assertEqual(self.h.append([initial]),0)
        with self.assertRaisesRegex(ValueError,"conflicting replay"):
            self.h.append([reading("new",91,92,22),reading("base",90,91,99)])
        self.assertEqual(self.h.db.execute("SELECT COUNT(*) FROM readings").fetchone()[0],1)
        with self.assertRaisesRegex(ValueError,"ambiguous revision"):
            self.h.append([reading("ambiguous",90,91,10)])
        self.assertEqual(self.h.db.execute("SELECT COUNT(*) FROM readings").fetchone()[0],1)

    def test_post_cutoff_append_never_changes_available(self):
        cases, rows = fixture(80)
        for c in cases:
            before = [r for r in rows if r.asset==c["asset"] and r.recorded<=c["decision"]]
            after = [r for r in rows if r.asset==c["asset"] and r.recorded>c["decision"]]
            self.h.append(before)
            snap = self.h.audit(c["asset"],c["decision"])
            self.h.append(after)
            self.assertEqual(snap,self.h.audit(c["asset"],c["decision"]))

    def test_reopen_persists_log(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/"history.db"
            h = History(p)
            row = reading("base",90,91,10)
            h.append([row]); h.close()
            h = History(p)
            try:
                self.assertEqual(h.append([row]),0)
                self.assertEqual(h.lookup("A",100)["vibration"],row)
            finally:
                h.close()

    def test_concurrent_replay_serializes_twelve_writers(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/"history.db"
            h = History(p)
            h.close()
            barrier = Barrier(12)
            batch = [reading("same",90,91,22)]
            def write(_):
                h = History(p)
                try:
                    barrier.wait(timeout=10)
                    return h.append(batch)
                finally:
                    h.close()
            with ThreadPoolExecutor(max_workers=12) as workers:
                counts = list(workers.map(write,range(12)))
            self.assertEqual(sorted(counts),[0]*11+[1])
            h = History(p)
            try:
                self.assertEqual(h.lookup("A",100)["vibration"].value,22)
                self.assertEqual(h.db.execute("SELECT COUNT(*) FROM readings").fetchone()[0],1)
            finally:
                h.close()

    def test_invalid_inputs_fail_closed(self):
        for r in [reading("x",100,99,5),reading("x",True,100,5),
                  reading("x",90,92,float("nan")),reading("x",90,92,float("inf")),
                  reading("x",90,92,101),reading("x",90,92,False),
                  reading("x",90,92,1,feature="unknown"),reading("",90,92,1)]:
            with self.assertRaises(ValueError):
                self.h.append([r])
        for kwargs in [{"ttl":-1},{"ttl":1.5},{"policy":"ignore"}]:
            with self.assertRaises(ValueError):
                self.h.lookup("A",100,**kwargs)
        self.assertIsNone(self.h.lookup("A",100)["vibration"])

    def test_order_independent(self):
        rows = [reading("base",90,91,10),reading("fresh",98,99,20),reading("withdraw",98,100,None)]
        self.h.append(rows[::-1])
        self.assertEqual(self.h.lookup("A",100)["vibration"].id,"base")


class StudyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report, cls.cases, cls.readings, cls.features = evaluate()

    def test_time_and_asset_split(self):
        train_cases, holdout = self.cases[:TRAIN],self.cases[TRAIN:]
        self.assertLess(max(c["label_at"] for c in train_cases),min(c["decision"] for c in holdout))
        self.assertFalse({c["asset"] for c in train_cases}&{c["asset"] for c in holdout})

    def test_available_features_never_leak(self):
        for c, rows in zip(self.cases,self.features["available"]):
            for feature,r in rows.items():
                if r:
                    self.assertEqual(r["asset"],c["asset"])
                    self.assertEqual(r["feature"],feature)
                    self.assertLessEqual(r["measured"],r["recorded"])
                    self.assertLessEqual(r["recorded"],c["decision"])
                    self.assertGreaterEqual(r["measured"],c["decision"]-12)

    def test_real_training_comparison(self):
        r=self.report["results"]
        self.assertEqual(r["available"]["offline"],r["available"]["serving"])
        self.assertEqual(r["available"]["future"]+r["available"]["late"],0)
        self.assertGreater(r["latest"]["future"],0)
        self.assertEqual(r["event"]["future"],0)
        self.assertGreater(r["event"]["late"],0)
        self.assertLess(r["available"]["serving"]["log_loss"],r["event"]["serving"]["log_loss"])
        self.assertLess(r["available"]["serving"]["log_loss"],self.report["prevalence_baseline"]["log_loss"])
        self.assertGreater(r["event"]["offline"]["accuracy"],r["event"]["serving"]["accuracy"])
        for p in POLICIES:
            for key in ("offline","serving"):
                m=r[p][key]
                self.assertEqual(m["tp"]+m["fp"]+m["tn"]+m["fn"],400)
        self.assertNotEqual(self.report["weights"]["available"],self.report["weights"]["event"])

    def test_model_math_and_missing_indicators(self):
        absent = {f: None for f in FEATURES}
        self.assertEqual(vector(absent),[1,0,1,0,1])
        self.assertAlmostEqual(predict([0]*5,absent),0.5)
        weights=train([absent]*10,[1]*8+[0]*2)
        self.assertGreater(predict(weights,absent),.5)
        self.assertEqual(metrics([.9,.1],[1,0])["correct"],2)


if __name__ == "__main__":
    unittest.main()
