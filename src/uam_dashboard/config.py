from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


LOG_COLUMNS = ["simt", "id", "lat", "lon", "distflown", "alt", "cas", "tas", "gs"]
EXTENDED_LOG_COLUMNS = [
    "simt",
    "id",
    "lat",
    "lon",
    "distflown",
    "alt",
    "hdg",
    "trk",
    "cas",
    "tas",
    "gs",
    "vs",
]
METERS_PER_NM = 1852.0
FEET_TO_METERS = 0.3048
SAO_PAULO_CENTER = [-23.5505, -46.6333]
DEFAULT_REH_XML_PATH = Path(__file__).resolve().parents[2] / "data" / "xml" / "CV_REH_XP_SAO_PAULO.xml"
DEFAULT_UAM_CSV_PATH = Path(__file__).resolve().parents[2] / "data" / "corridors" / "scenario_horizontal_3000ft_expanded_displaced.csv"


@dataclass(frozen=True)
class DashboardConfig:
    """Analysis settings used by the static dashboard generator."""

    log_paths: tuple[Path, ...]
    workers: int = 1
    scenario_paths: tuple[Path, ...] = ()
    output_dir: Path = Path("docs")
    data_dir: Path = Path("data")
    reh_xml_path: Path | None = None
    uam_corridor_csv_path: Path | None = None
    uam_corridor_csv_by_scenario: dict[str, Path] = field(default_factory=dict)
    flight_instance_gap_seconds: float = 300.0
    flight_instance_reset_distance_m: float = 250.0
    flight_instance_jump_m: float = 5000.0
    lowc_horizontal_m: float = 500.0
    # Limiar LoWC configurável; NMAC segue 152 m / 30 m do Produto 3 final.
    lowc_vertical_m: float = 137.16
    nmac_horizontal_m: float = 152.0
    nmac_vertical_m: float = 30.0
    # Produto 3 final, Eq. 3.2: beta é o fator ACAS X; a probabilidade
    # condicional provisória vem da calibração de Chen et al. (2024).
    mac_beta: float = 0.005
    mac_probability_given_nmac: float = 5.038e-3
    lowc_exclusions_path: str | None = None
    tls_target_per_flight_hour: float = 8.9e-6
    tls_epsilon: float = 1e-15
    conflict_sample_seconds: int = 1
    track_sample_stride: int = 20
    visualization_3d_sample_seconds: int = 5
    visualization_3d_ground_msl_ft: float = 2621.0
    trajectory_shape_points: int = 12
    trajectory_cluster_distance_m: float = 1200.0
    trajectory_endpoint_tolerance_m: float = 2500.0
    conformity_tolerance_m: float = 250.0
    capacity_window_seconds: int = 900
    capacity_reference_percentile: float = 0.95
    crossing_capture_radius_m: float = 250.0
    heatmap_sample_stride: int = 10
    heatmap_grid_degrees: float = 0.001
    # Background airport traffic (FR24 peak day). None disables the extra set.
    airport_traffic_path: Path | None = None
    airport_traffic_max_gap_seconds: float = 60.0
    # Fixed for every scenario: the airport traffic is not managed by the UAM
    # deconfliction, so its threshold does not follow the scenario LoWC.
    airport_lowc_horizontal_m: float = 500.0
    airport_lowc_vertical_m: float = 137.16
    # Terminal hovers never deleted by BlueSky (see log_cleaning.py); 0 disables.
    trim_terminal_hover_seconds: float = 60.0
    terminal_hover_speed_mps: float = 1.0
