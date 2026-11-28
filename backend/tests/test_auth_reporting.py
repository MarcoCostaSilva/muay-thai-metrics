"""Autenticação (JWT do Supabase) e relatório CSV/Pandas."""

import time
import unittest

import jwt

from app.config import Settings
from app.services.auth import AuthError, bearer_from_header, verify_token
from app.services.reporting import strikes_to_csv, strikes_to_dataframe, summary_dataframe
from mtm_core.power_index import summarize_by_type

SECRET = "segredo-de-teste-com-32-bytes-ou-mais!!"


def token(sub="u1", exp=300, aud="authenticated", secret=SECRET):
    return jwt.encode({"sub": sub, "aud": aud, "exp": int(time.time()) + exp}, secret, algorithm="HS256")


class AuthTests(unittest.TestCase):
    def setUp(self):
        self.on = Settings(auth_required=True, supabase_jwt_secret=SECRET)

    def test_desligada_nao_exige_token(self):
        self.assertIsNone(verify_token(None, Settings(auth_required=False)))

    def test_token_valido_devolve_usuario(self):
        self.assertEqual(verify_token(token("abc"), self.on), "abc")

    def test_ausente_expirado_publico_errado_e_segredo_ausente(self):
        for bad in (None, token(exp=-10), token(aud="anon"), token(secret="outro-segredo-diferente-com-32-bytes!!")):
            with self.assertRaises(AuthError):
                verify_token(bad, self.on)
        with self.assertRaises(AuthError):
            verify_token(token(), Settings(auth_required=True))

    def test_cabecalho_bearer(self):
        self.assertEqual(bearer_from_header("Bearer xyz"), "xyz")
        self.assertIsNone(bearer_from_header("Basic xyz"))
        self.assertIsNone(bearer_from_header(None))


def golpe(id_, type_, v, **extra):
    return {"id": id_, "fighter": "athlete", "type": type_, "peakSpeed": v, "flags": [], "falsePositive": False,
            "power": {"momentum": v * 2, "kineticEnergyJ": v * 10}, **extra}


class ReportingTests(unittest.TestCase):
    STRIKES = [golpe(1, "jab", 6), golpe(2, "jab", 8), golpe(3, "jab", 20, falsePositive=True),
               golpe(4, "jab", 9, flags=["baixa_visibilidade"]), golpe(5, "direto (cross)", 7, manualType="jab"),
               golpe(6, "chute circular", 11)]

    def test_csv_usa_tipo_corrigido_e_achata_potencia(self):
        df = strikes_to_dataframe(self.STRIKES)
        self.assertEqual(df.loc[4, "type"], "jab")
        self.assertEqual(df.loc[3, "flags"], "baixa_visibilidade")
        self.assertEqual(df.loc[0, "momentum"], 12)
        self.assertEqual(len(strikes_to_csv(self.STRIKES).strip().splitlines()), 7)

    def test_resumo_pandas_coincide_com_o_do_nucleo(self):
        ref = summarize_by_type(self.STRIKES)
        df = summary_dataframe(self.STRIKES)
        for typ, r in ref.items():
            self.assertEqual(int(df.loc[typ, "count"]), r["count"])
            self.assertAlmostEqual(df.loc[typ, "meanPeakSpeed"], r["meanPeakSpeed"], places=9)
            self.assertAlmostEqual(df.loc[typ, "maxMomentum"], r["maxMomentum"], places=9)


if __name__ == "__main__":
    unittest.main()
