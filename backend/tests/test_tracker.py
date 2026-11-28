"""Porte de tracker.test.js."""

import unittest

from mtm_core.pipeline import analyze_fight, prepare_fight
from mtm_core.power_index import add_power_metrics
from mtm_core.strike_detector import detect_strikes
from mtm_core.tracker import (
    annotate_target_proximity, best_preview_index, facing_from_opponent, track_fighters, track_to_series,
)

from .helpers import make_fight

THR = {"hand": 2.2, "foot": 2.8, "knee": 2.0}


def setup(**opts):
    series, truth = make_fight(**opts)
    tracks, _ = track_fighters(series)
    pure = {}
    for tr in tracks:
        c = {"A": 0, "B": 0}
        for i, k in enumerate(tr.pose_idx):
            if k >= 0:
                c[truth[i][k]] += 1
        pure[tr.id] = c
    ath = next(t for t in tracks if pure[t.id]["A"] > pure[t.id]["B"])
    opp = next(t for t in tracks if t is not ath)
    return series, truth, tracks, pure, ath, opp


class TrackerTests(unittest.TestCase):
    def test_mantem_identidade(self):
        series, _truth, tracks, pure, _a, _o = setup()
        self.assertEqual(len(tracks), 2)
        for c in pure.values():
            self.assertEqual(min(c["A"], c["B"]), 0, "uma trilha misturou as duas pessoas")
            self.assertGreater(max(c["A"], c["B"]), 0.85 * len(series.frames))

    def test_direcao_vem_do_adversario(self):
        series, _t, _tr, _p, ath, opp = setup()
        sa, so = track_to_series(series, ath), track_to_series(series, opp)
        fa, fo = facing_from_opponent(sa, so), facing_from_opponent(so, sa)
        self.assertGreater(fa.count(1) / len(fa), 0.95)
        self.assertGreater(fo.count(-1) / len(fo), 0.95)

    def test_modo_corpo_acha_os_5_golpes_com_camera_na_mao(self):
        series, _t, _tr, _p, ath, opp = setup()
        sa, so = track_to_series(series, ath), track_to_series(series, opp)
        r = detect_strikes(sa, body_frame={"heightM": 1.8}, facing_by_frame=facing_from_opponent(sa, so), thresholds=THR)
        tipos = [s["type"] for s in r["strikes"]]
        self.assertEqual(tipos.count("jab"), 4)
        self.assertEqual(tipos.count("direto (cross)"), 1)
        self.assertEqual(len(tipos), 5)
        for s in r["strikes"]:
            self.assertTrue(3.9 < s["peakSpeed"] < 5.3, f"pico {s['peakSpeed']}")

    def test_adversario_chute_detectado_e_passo_descartado(self):
        series, _t, _tr, _p, ath, opp = setup()
        sa, so = track_to_series(series, ath), track_to_series(series, opp)
        r = detect_strikes(so, body_frame={"heightM": 1.75}, stance="unknown",
                           facing_by_frame=facing_from_opponent(so, sa), fighter="opponent", thresholds=THR)
        self.assertEqual([s["type"] for s in r["strikes"]], ["chute circular"])
        self.assertGreaterEqual(r["meta"]["discardedSteps"], 1)

    def test_proximidade_do_alvo_e_potencia(self):
        series, _t, _tr, _p, ath, opp = setup()
        sa, so = track_to_series(series, ath), track_to_series(series, opp)
        r = detect_strikes(sa, body_frame={"heightM": 1.8}, facing_by_frame=facing_from_opponent(sa, so), thresholds=THR)
        com_alvo = annotate_target_proximity(add_power_metrics(r["strikes"], {"massKg": 75, "sex": "male"}), sa, so)
        for s in com_alvo:
            self.assertIsNotNone(s["targetProximity"])
            self.assertGreater(s["power"]["momentum"], 0)
        self.assertIsInstance(best_preview_index(series, setup()[2]), int)

    def test_times_preservado_em_track_to_series(self):
        series, _t, _tr, _p, ath, _o = setup()
        self.assertEqual(track_to_series(series, ath).times, series.times)

    def test_modo_luta_exige_series_multi(self):
        series, *_ = setup()
        series.multi = False
        with self.assertRaises(ValueError):
            track_fighters(series)


class PipelineTests(unittest.TestCase):
    def test_fluxo_de_luta_completo(self):
        series, _truth, *_ = setup()
        prep = prepare_fight(series)
        self.assertEqual(len(prep["tracks"]), 2)
        self.assertEqual(len(prep["boxes"]), 2)
        athlete = {"massKg": 75, "heightM": 1.8, "sex": "male", "stance": "orthodox"}
        # o atleta é a trilha em que aparece a pessoa A; descobre-se como no teste do JS
        tracks = prep["tracks"]
        for chosen in (tracks[0].id, tracks[1].id):
            res = analyze_fight(series, tracks, chosen, athlete, opponent_height_m=1.75, track_warnings=prep["warnings"])
            self.assertEqual(res["mode"], "fight")
            self.assertTrue(res["hasOpponent"])
            ids = [s["id"] for s in res["strikes"]]
            self.assertEqual(ids, list(range(1, len(ids) + 1)))
            self.assertTrue(all("manualType" in s and s["falsePositive"] is False for s in res["strikes"]))
            self.assertTrue(all(s["power"] for s in res["strikes"] if s["fighter"] == "athlete"))
            self.assertTrue(all("power" not in s for s in res["strikes"] if s["fighter"] == "opponent"))
        with self.assertRaises(ValueError):
            analyze_fight(series, tracks, "Z", athlete)


if __name__ == "__main__":
    unittest.main()
