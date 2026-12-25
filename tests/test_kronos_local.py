from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'kronos-local'))
from server import validate, sessions


class LocalRequest(unittest.TestCase):
    def setUp(self):
        self.data = dict(symbol='0.001696', days=5, samples=1,
                         bars=[[day,10,11,9,10,5000] for day in sessions('2026-01-01',60)])

    def test_sessions(self):
        self.assertEqual(sessions('2026-09-30',2),['2026-10-08','2026-10-09'])
        self.assertEqual(sessions('2026-12-31',1),['2027-01-04'])

    def test_limits(self):
        self.assertEqual(validate(self.data)[:3],('0.001696',5,1))
        for patch in [dict(symbol='../'),dict(days=60),dict(samples=True),dict(samples=6),
                      dict(bars=self.data['bars'][:-1]),dict(bars=self.data['bars'][::-1])]:
            with self.assertRaises(ValueError):
                validate({**self.data,**patch})

    def test_ohlcv(self):
        for k,bad in [(0,'2026-02-30'),(1,0),(2,9),(3,11),(4,float('nan')),(5,-1)]:
            with self.assertRaises(ValueError):
                bars=[r[:] for r in self.data['bars']]
                bars[0][k]=bad
                validate({**self.data,'bars':bars})

class RollingRequest(unittest.TestCase):
    def test_bounds(self):
        from server import validate_backtest
        rows = [[d, 10, 12, 9, 11, 5000] for d in sessions('2024-01-02', 426)]
        for hist in (60, 120, 240, 400):
            for stride in range(1, 6):
                obj = dict(symbol='0.001696', history=hist, stride=stride,
                           bars=rows[:hist+5*stride])
                self.assertEqual(validate_backtest(obj)[2:4], (hist, stride))
        for patch in [dict(stride=True),dict(stride=0),dict(stride=6),
                      dict(history=399),dict(bars=rows),dict(bars=rows[:402]),
                      dict(bars=rows[:399]),dict(symbol='x')]:
            with self.assertRaises(ValueError):
                validate_backtest({**obj, **patch})

    def test_grid(self):
        from server import validate_backtest
        bars = [[d,10,12,9,11,5000] for d in sessions('2026-01-02',60)]
        common=dict(symbol='0.001696',bars=bars)
        for temp in (0.5,0.8,1,1.2):
            for count in (5,10,20):
                self.assertEqual(validate(dict(common,days=5,samples=count,temperature=temp,repeatable=True))[4:],(temp,True))
            self.assertEqual(validate_backtest(dict(common,history=60,stride=1,temperature=temp))[-1],temp)
        for bad in (True,0,2,'0.8',float('nan')):
            with self.assertRaises(ValueError):
                validate(dict(common,days=5,samples=20,temperature=bad))
            with self.assertRaises(ValueError):
                validate_backtest(dict(common,history=60,stride=1,temperature=bad))
