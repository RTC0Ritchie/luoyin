"""落音谱面生成工具。"""

from dataclasses import dataclass

SAMPLE_RATE = 44100


@dataclass(frozen=True)
class Difficulty:
    approach_ms: int
    min_step_ms: int
    density: tuple[float, float, float]
    max_eighth_run: int
    min_odd_salience: float
    max_odd_percent: int
    max_sixteenth_run: int | None


PARAMETERS = {
    "easy": Difficulty(900, 240, (0.90, 1.30, 1.70), 4, 0.50, 15, None),
    "normal": Difficulty(800, 130, (1.40, 2.10, 2.80), 4, 0.50, 15, None),
    "hard": Difficulty(700, 130, (2.00, 3.00, 4.00), 8, 0.35, 35, 4),
}
DIFFICULTIES = tuple(PARAMETERS)
APPROACH_MS = {d: params.approach_ms for d, params in PARAMETERS.items()}
