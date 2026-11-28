"""Porte de frameSeek.test.js + testes com vídeo real de taxa variável (OpenCV)."""

import unittest
from pathlib import Path

from mtm_core.frame_clock import FrameClock
from mtm_core.video import CvVideoSource, estimate_frame_rate

FIXTURE = Path(__file__).parent / "fixtures" / "vfr_irregular.mp4"
VFR_TIMES = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2, 0.23, 0.25, 0.3, 0.34, 0.36, 0.41, 0.43, 0.5]


class FakeVideo:
    """Imita o Chrome: o quadro mostrado após pedir ``t`` é o último com tempo <= t; o timestamp só
    chega quando um quadro NOVO é apresentado."""

    def __init__(self, frame_times, callback_works=True, supports_callback=True, hidden=False):
        self.frame_times = frame_times
        self.callback_works = callback_works
        self.supports_frame_time = supports_callback
        self.hidden = hidden
        self.current_time = 0.0  # o instante PEDIDO, não o do quadro
        self.shown = None

    def seek_to(self, t):
        self.current_time = t
        frame = next((f for f in reversed(self.frame_times) if f <= t), self.frame_times[0])
        is_new = frame != self.shown
        self.shown = frame
        if is_new and self.callback_works and self.supports_frame_time:
            return frame
        return None


class FrameClockTests(unittest.TestCase):
    def test_taxa_variavel_devolve_instante_real_do_quadro(self):
        frames = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2]
        clock = FrameClock(FakeVideo(frames))
        got = [clock.seek(t).time for t in [0.01, 0.035, 0.06, 0.09, 0.125, 0.15, 0.18]]
        self.assertEqual(got, [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16])
        self.assertEqual(clock.stats["exact"], 7)
        self.assertEqual(clock.stats["approximate"], 0)

    def test_metodo_antigo_erra_no_mesmo_video(self):
        clock = FrameClock(FakeVideo([0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2], supports_callback=False))
        r = clock.seek(0.125)
        self.assertFalse(r.exact)
        self.assertEqual(r.time, 0.125)  # o quadro mostrado era o de 0,11 s
        self.assertEqual(clock.stats["approximate"], 1)

    def test_sem_timestamp_usa_tempo_pedido_e_conta_aproximado(self):
        clock = FrameClock(FakeVideo([0, 0.04, 0.08], supports_callback=False))
        clock.seek(0.05)
        clock.seek(0.07)
        self.assertEqual(clock.stats, {"exact": 0, "approximate": 2, "repeated": 0})

    def test_timestamp_que_nunca_chega_desiste_do_metodo_exato(self):
        times = [0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32]
        clock = FrameClock(FakeVideo(times, callback_works=False, hidden=True), max_misses=3)
        for i in range(9):
            clock.seek(i * 0.04 + 0.02)
        self.assertFalse(clock.exact_mode)
        self.assertEqual(clock.stats["exact"], 0)
        self.assertEqual(clock.stats["approximate"], 9)

    def test_seek_no_mesmo_quadro_e_sinalizado_como_repetido(self):
        clock = FrameClock(FakeVideo([0, 0.1, 0.2]))
        a = clock.seek(0.12)
        b = clock.seek(0.15)  # mesmo quadro (0,1)
        self.assertEqual(a.time, 0.1)
        self.assertTrue(b.repeated)
        self.assertEqual(b.time, 0.1)
        self.assertEqual(clock.stats["repeated"], 1)


class RealVfrVideoTests(unittest.TestCase):
    """Vídeo H.264 real com intervalos irregulares entre quadros (gerado com ffmpeg)."""

    def test_leitura_sequencial_traz_o_pts_real_de_cada_quadro(self):
        with CvVideoSource(str(FIXTURE)) as src:
            got = [round(t, 3) for _i, t, _f in src.iter_frames()]
            self.assertEqual(src.stats["approximate"], 0)
        self.assertEqual(got, VFR_TIMES)

    def test_fps_estimado_pela_mediana_dos_intervalos(self):
        fps = estimate_frame_rate(VFR_TIMES)
        self.assertAlmostEqual(fps, 1 / 0.03, delta=1.0)  # mediana "superior" dos intervalos
        self.assertIsNone(estimate_frame_rate([0, 0.1]))

    def test_frameclock_sobre_opencv_devolve_quadro_real(self):
        with CvVideoSource(str(FIXTURE)) as src:
            clock = FrameClock(src)
            got = [round(clock.seek(t).time, 3) for t in (0.125, 0.15, 0.036)]
        self.assertEqual(got[0], 0.11)  # o quadro mostrado, não o instante pedido
        self.assertEqual(got[2], 0.02)
        self.assertEqual(got[1], 0.14)
        self.assertEqual(clock.stats["exact"], 3)

    def test_janela_com_start_e_end(self):
        with CvVideoSource(str(FIXTURE)) as src:
            got = [round(t, 3) for _i, t, _f in src.iter_frames(start=0.1, end=0.3)]
        self.assertEqual(got, [0.11, 0.14, 0.16, 0.2, 0.23, 0.25])

    def test_arquivo_invalido_da_erro_claro(self):
        with self.assertRaises(ValueError):
            CvVideoSource("/nao/existe.mp4")


if __name__ == "__main__":
    unittest.main()
