"""The UK road-collision study: download and cleaning. Every row here is made up for the tests."""

import csv
import io
import json
from email.message import Message
from fnmatch import fnmatchcase
from pathlib import Path

import pandas as pd
import pytest

from backend.config import REPO_ROOT
from backend.ml import download as downloader
from backend.ml.clean import EXCLUDED, FEATURES, META, TARGET, CleanResult, load_clean
from backend.ml.download import YEARS, download, file_name

GOOD_CSV = b"collision_index,collision_year\n2021010000001,2021\n"


class FakeSite:
    """Stands in for the Department for Transport website."""

    def __init__(self, body: bytes = GOOD_CSV, announced_size: int | None = None):
        self.body = body
        self.announced_size = len(body) if announced_size is None else announced_size
        self.requests = []

    def __call__(self, request, timeout):
        self.requests.append(request)
        response = io.BytesIO(self.body)
        response.headers = Message()
        response.headers["Content-Length"] = str(self.announced_size)
        return response


@pytest.fixture
def site(monkeypatch: pytest.MonkeyPatch) -> FakeSite:
    fake = FakeSite()
    monkeypatch.setattr(downloader, "urlopen", fake)
    return fake


def test_download_saves_three_files_per_year(site, tmp_path):
    files = download([2021, 2022], tmp_path / "raw")
    assert len(files) == 6 and all(file.read_bytes() == GOOD_CSV for file in files)
    assert site.requests[0].full_url == (
        "https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-2021.csv"
    )


def test_download_does_not_say_who_is_asking(site, tmp_path):
    download([2021], tmp_path)
    assert {request.get_header("User-agent") for request in site.requests} == {"Mozilla/5.0 (compatible; csv-download)"}


def test_download_keeps_files_that_are_already_there(site, tmp_path):
    kept = tmp_path / file_name("vehicle", 2021)
    kept.write_text("already here")
    download([2021], tmp_path)
    assert kept.read_text() == "already here"
    assert len(site.requests) == 2


@pytest.mark.parametrize(
    "broken",
    [
        FakeSite(GOOD_CSV, announced_size=len(GOOD_CSV) + 1),
        FakeSite(b"<html>Try again later</html>"),
        FakeSite(b""),
    ],
    ids=["cut short", "a web page", "empty"],
)
def test_a_broken_download_is_never_kept(broken, monkeypatch, tmp_path):
    monkeypatch.setattr(downloader, "urlopen", broken)
    with pytest.raises(OSError, match="collision-2021.csv"):
        download([2021], tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_default_years_and_folder():
    assert list(downloader.YEARS) == [2021, 2022, 2023, 2024, 2025]
    assert downloader.RAW_DIR.parts[-2:] == ("data", "raw")


def test_file_names_match_the_official_ones():
    assert Path(file_name("casualty", 2025)).name == "dft-road-casualty-statistics-casualty-2025.csv"


# The real column names, the same in the 2021 and 2025 files.
HEADERS = {
    "collision": """
        collision_index collision_year collision_ref_no location_easting_osgr location_northing_osgr
        longitude latitude police_force collision_severity number_of_vehicles number_of_casualties date
        day_of_week time local_authority_district local_authority_ons_district local_authority_highway
        local_authority_highway_current first_road_class first_road_number road_type speed_limit
        junction_detail_historic junction_detail junction_control second_road_class second_road_number
        pedestrian_crossing_human_control_historic pedestrian_crossing_physical_facilities_historic
        pedestrian_crossing light_conditions weather_conditions road_surface_conditions
        special_conditions_at_site carriageway_hazards_historic carriageway_hazards urban_or_rural_area
        did_police_officer_attend_scene_of_accident trunk_road_flag lsoa_of_accident_location
        enhanced_severity_collision collision_injury_based collision_adjusted_severity_serious
        collision_adjusted_severity_slight
    """.split(),
    "vehicle": """
        collision_index collision_year collision_ref_no vehicle_reference vehicle_type
        towing_and_articulation vehicle_manoeuvre_historic vehicle_manoeuvre vehicle_direction_from
        vehicle_direction_to vehicle_location_restricted_lane_historic vehicle_location_restricted_lane
        junction_location skidding_and_overturning hit_object_in_carriageway vehicle_leaving_carriageway
        hit_object_off_carriageway first_point_of_impact vehicle_left_hand_drive
        journey_purpose_of_driver_historic journey_purpose_of_driver sex_of_driver age_of_driver
        age_band_of_driver engine_capacity_cc propulsion_code age_of_vehicle generic_make_model
        driver_imd_decile lsoa_of_driver escooter_flag driver_distance_banding
    """.split(),
    "casualty": """
        collision_index collision_year collision_ref_no vehicle_reference casualty_reference casualty_class
        sex_of_casualty age_of_casualty age_band_of_casualty casualty_severity pedestrian_location
        pedestrian_movement car_passenger bus_or_coach_passenger pedestrian_road_maintenance_worker
        casualty_type casualty_imd_decile lsoa_of_casualty enhanced_casualty_severity casualty_injury_based
        casualty_adjusted_severity_serious casualty_adjusted_severity_slight casualty_distance_banding
        escooter_flag
    """.split(),
}
NO_ROWS = {"2021": 0, "2022": 0, "2023": 0, "2024": 0, "2025": 0}
ORDINARY_COLLISION = {
    "location_easting_osgr": "430000", "location_northing_osgr": "433000", "longitude": "-1.54", "latitude": "53.79",
    "collision_severity": "3", "number_of_vehicles": "1", "date": "10/02/2021", "time": "14:44",
    "local_authority_ons_district": "E08000035", "day_of_week": "4", "speed_limit": "30", "first_road_class": "3",
    "road_type": "6", "junction_detail": "0", "pedestrian_crossing": "0", "light_conditions": "1",
    "weather_conditions": "1", "road_surface_conditions": "1", "urban_or_rural_area": "1",
}


class RawFiles:
    """Small copies of the official files. Columns that a test does not set hold 1."""

    def __init__(self, folder: Path):
        self.folder = folder
        self.rows = {(table, year): [] for table in HEADERS for year in YEARS}

    def add(self, index: str, year: int = 2021, vehicles=("9",), casualties=("1",), **values: str) -> None:
        self._row("collision", year, index, **ORDINARY_COLLISION | values)
        for vehicle_type in vehicles:
            self._row("vehicle", year, index, vehicle_type=vehicle_type)
        for casualty_class in casualties:
            self._row("casualty", year, index, casualty_class=casualty_class)

    def _row(self, table: str, year: int, index: str, **values: str) -> None:
        row = dict.fromkeys(HEADERS[table], "1") | {"collision_index": index, "collision_year": str(year)}
        assert values.keys() <= row.keys()
        self.rows[table, year].append(row | values)

    def clean(self) -> CleanResult:
        for (table, year), rows in self.rows.items():
            with (self.folder / file_name(table, year)).open("w", newline="") as target:
                writer = csv.DictWriter(target, HEADERS[table])
                writer.writeheader()
                writer.writerows(rows)
        return load_clean(self.folder)


@pytest.fixture
def raw(tmp_path: Path) -> RawFiles:
    return RawFiles(tmp_path)


def by_id(result: CleanResult) -> pd.DataFrame:
    return result.frame.set_index("collision_index")


def test_ids_keep_their_leading_zeros(raw):
    raw.add("0021000001", vehicles=["1"])
    raw.add("21000001", vehicles=["9"])
    frame = by_id(raw.clean())
    assert list(frame.index) == ["0021000001", "21000001"]
    assert list(frame["involves_cycle"]) == [1, 0]


@pytest.mark.parametrize(
    ("column", "code"),
    [
        ("day_of_week", "-1"), ("speed_limit", "-1"), ("number_of_vehicles", "-1"), ("road_type", "-1"),
        ("junction_detail", "-1"), ("weather_conditions", ""),
        # "Unknown" in the official guide.
        ("speed_limit", "99"), ("road_type", "9"), ("junction_detail", "99"), ("pedestrian_crossing", "99"),
        ("weather_conditions", "9"), ("road_surface_conditions", "9"), ("urban_or_rural_area", "3"),
    ],
)
def test_missing_and_unknown_codes_become_missing(raw, column, code):
    raw.add("a")
    raw.add("b", **{column: code})
    result = raw.clean()
    assert list(by_id(result)[column].isna()) == [False, True]
    assert result.quality["missing_share"][column] == 0.5


def test_codes_that_still_say_something_are_kept(raw):
    # Dark, but the street lighting is unknown. Weather "other". Not at a junction.
    raw.add("a", light_conditions="7", weather_conditions="8", junction_detail="0")
    row = raw.clean().frame.iloc[0]
    assert (row["light_conditions"], row["weather_conditions"], row["junction_detail"]) == (7, 8, 0)


def test_duplicates_are_removed_and_counted(raw):
    raw.add("a", speed_limit="20")
    raw.add("a", speed_limit="60")
    raw.add("a", year=2022)
    raw.add("b", year=2022)
    frame, quality = raw.clean()
    assert list(frame["collision_index"]) == ["a", "b"]
    assert frame["speed_limit"].iloc[0] == 20
    assert quality["rows_read"] == {"2021": 2, "2022": 2, "2023": 0, "2024": 0, "2025": 0}
    assert quality["duplicates_removed"] == {"2021": 1, "2022": 1, "2023": 0, "2024": 0, "2025": 0}
    assert quality["rows_kept"] == {"2021": 1, "2022": 1, "2023": 0, "2024": 0, "2025": 0}


def test_rows_without_coordinates_are_removed_and_counted(raw):
    raw.add("kept")
    for number, column in enumerate(["location_easting_osgr", "location_northing_osgr", "latitude", "longitude"]):
        raw.add(f"blank{number}", **{column: ""})
    raw.add("minus one", year=2025, location_easting_osgr="-1", location_northing_osgr="-1")
    frame, quality = raw.clean()
    assert list(frame["collision_index"]) == ["kept"]
    assert quality["rows_without_coordinates_removed"] == {"2021": 4, "2022": 0, "2023": 0, "2024": 0, "2025": 1}
    assert quality["rows_invalid_coordinates_removed"] == NO_ROWS


def test_coordinates_outside_great_britain_are_removed(raw):
    raw.add("leeds")
    raw.add("outlier", latitude="34.0", longitude="71.5")
    result = raw.clean()
    assert list(result.frame["collision_index"]) == ["leeds"]
    assert result.quality["rows_invalid_coordinates_removed"]["2021"] == 1


def test_a_real_longitude_of_minus_one_is_kept(raw):
    raw.add("a", longitude="-1.0")
    assert list(raw.clean().frame["longitude"]) == [-1.0]


def test_the_frame_holds_only_the_agreed_columns(raw):
    raw.add("a", vehicles=["9", "9"], casualties=["1", "2", "3"])
    frame = raw.clean().frame
    assert len(frame) == 1
    assert list(frame.columns) == [*META, *FEATURES, TARGET]
    assert [column for column in frame if any(fnmatchcase(column, pattern) for pattern in EXCLUDED)] == []


def test_features_meta_and_target_do_not_overlap():
    assert set(FEATURES) & set(META) == set()
    assert TARGET not in {*FEATURES, *META}
    assert all(EXCLUDED.values())


def test_excluded_covers_the_columns_that_give_the_answer_away_or_are_personal():
    real_columns = {column for header in HEADERS.values() for column in header}
    covered = {column for column in real_columns if any(fnmatchcase(column, pattern) for pattern in EXCLUDED)}
    assert {
        "enhanced_severity_collision", "collision_injury_based", "collision_adjusted_severity_serious",
        "casualty_severity", "number_of_casualties", "did_police_officer_attend_scene_of_accident", "police_force",
        "junction_detail_historic", "sex_of_driver", "sex_of_casualty", "age_of_driver", "age_band_of_casualty",
        "driver_imd_decile", "casualty_imd_decile", "lsoa_of_driver", "lsoa_of_casualty",
    } <= covered
    assert all(any(fnmatchcase(column, pattern) for column in real_columns) for pattern in EXCLUDED)


@pytest.mark.parametrize(
    ("vehicles", "casualties", "expected"),
    [
        (["9"], ["1"], set()),
        (["9"], ["1", "3"], {"pedestrian"}),
        (["9", "1"], ["1"], {"cycle"}),
        (["2"], ["1"], {"motorcycle"}),
        (["23"], ["1"], {"motorcycle"}),
        (["97"], ["1"], {"motorcycle"}),
        (["20"], ["1"], {"hgv"}),
        (["21", "9"], ["1"], {"hgv"}),
        (["11"], ["2"], {"bus"}),
        (["10", "19", "33", "90"], ["1"], set()),  # minibus, van, e-scooter, other
        (["1", "5", "21", "11"], ["3"], {"pedestrian", "cycle", "motorcycle", "hgv", "bus"}),
    ],
)
def test_flags_match_the_vehicles_and_casualties(raw, vehicles, casualties, expected):
    raw.add("other", vehicles=["1", "5", "21", "11"], casualties=["3"])
    raw.add("a", vehicles=vehicles, casualties=casualties)
    row = by_id(raw.clean()).loc["a"]
    flags = {name: row[f"involves_{name}"] for name in ("pedestrian", "cycle", "motorcycle", "hgv", "bus")}
    assert flags == {name: float(name in expected) for name in flags}


def test_a_flag_is_missing_when_the_vehicles_are_not_known(raw):
    raw.add("unknown", vehicles=["99", "1"])
    raw.add("goods vehicle of unknown weight", vehicles=["98"])
    raw.add("no rows", vehicles=[], casualties=[])
    frame = by_id(raw.clean())
    missing = {index: {column for column in frame if pd.isna(row[column])} for index, row in frame.iterrows()}
    assert missing == {
        "unknown": {"involves_motorcycle", "involves_hgv", "involves_bus"},
        "goods vehicle of unknown weight": {"involves_hgv"},
        "no rows": {f"involves_{name}" for name in ("pedestrian", "cycle", "motorcycle", "hgv", "bus")},
    }


@pytest.mark.parametrize("year", [2024, 2025])
def test_a_vehicle_or_person_code_that_is_new_after_2023_is_not_a_no(raw, year):
    raw.add("known", vehicles=["9", "33", "1", "5", "20", "11"], casualties=["1", "3"])
    raw.add("new", year=year, vehicles=["9", "34"], casualties=["1", "4"])
    raw.add("settled", year=year, vehicles=["1", "5", "20", "11", "34"], casualties=["3", "4"])
    raw.add("only known codes", year=year, vehicles=["9", "33"], casualties=["1"])
    frame, quality = raw.clean()
    flags = frame.set_index("collision_index").filter(like="involves_")
    assert flags.shape == (4, 5)
    assert flags.loc["new"].isna().all()
    assert (flags.loc["settled"] == 1).all()
    assert (flags.loc["only known codes"] == 0).all()
    expected = NO_ROWS | {str(year): 2}
    assert quality["unseen_vehicle_and_casualty_codes"] == {"vehicle_type": expected, "casualty_class": expected}


def test_missing_and_unknown_vehicle_types_are_not_counted_as_new_codes(raw):
    raw.add("known")
    raw.add("later", year=2024, vehicles=["-1", "99", ""], casualties=["-1"])
    counts = raw.clean().quality["unseen_vehicle_and_casualty_codes"]
    assert counts == {"vehicle_type": NO_ROWS, "casualty_class": NO_ROWS}


def test_new_vehicle_codes_are_counted_only_for_collisions_that_are_kept(raw):
    raw.add("known")
    raw.add("removed", year=2024, vehicles=["34"], latitude="")
    assert raw.clean().quality["unseen_vehicle_and_casualty_codes"]["vehicle_type"] == NO_ROWS


def test_time_and_date(raw):
    raw.add("a", time="06:59", date="02/11/2021")
    raw.add("b", time="")
    first, second = (row for _, row in raw.clean().frame.iterrows())
    assert (first["hour"], first["month"]) == (6, 11)
    assert (first["hour_sin"], first["hour_cos"]) == pytest.approx((1, 0), abs=1e-6)
    assert pd.isna([second["hour"], second["hour_sin"], second["hour_cos"]]).all()


def add_years(raw: RawFiles, column: str, codes: dict[int, list[str]]) -> None:
    for year, values in codes.items():
        for number, code in enumerate(values):
            raw.add(f"{year}-{number}", year=year, **{column: code})


def test_a_new_code_in_2024_drops_the_feature(raw):
    add_years(raw, "road_type", {2021: ["1"], 2022: ["2"], 2023: ["3"], 2024: ["1"] * 98 + ["12"] * 2})
    frame, quality = raw.clean()
    assert "road_type" not in frame
    assert list(quality["dropped_features"]) == ["road_type"]
    assert "2.0%" in quality["dropped_features"]["road_type"]
    assert "road_type" not in quality["unseen_2025_codes"]


def test_the_limit_is_over_one_percent_of_the_known_values(raw):
    add_years(raw, "road_type", {2021: ["1"], 2024: ["1"] * 99 + ["12"]})
    assert raw.clean().quality["dropped_features"] == {}
    # The same new code is over 1% once the missing values are left out.
    raw.rows["collision", 2024][0]["road_type"] = "-1"
    assert list(raw.clean().quality["dropped_features"]) == ["road_type"]


def test_new_codes_in_2024_under_the_limit_are_counted(raw):
    add_years(raw, "road_type", {2021: ["1"], 2024: ["1"] * 99 + ["12"], 2025: ["1", "12", "12"]})
    quality = raw.clean().quality
    assert quality["unseen_2024_codes"]["road_type"] == 1
    assert quality["unseen_2025_codes"]["road_type"] == 2
    assert set(quality["unseen_2024_codes"]) == set(quality["unseen_2025_codes"])
    assert sum(quality["unseen_2024_codes"].values()) == 1


def test_an_unknown_code_is_not_a_new_code(raw):
    add_years(raw, "junction_detail", {2021: ["0"], 2024: ["0", "99"], 2025: ["0", "99"]})
    quality = raw.clean().quality
    assert quality["dropped_features"] == {}
    assert quality["unseen_2025_codes"]["junction_detail"] == 0


def test_new_codes_in_2025_become_missing_and_never_drop_a_feature(raw):
    add_years(raw, "road_type", {2021: ["1"], 2024: ["1"], 2025: ["12", "12", "1"]})
    frame, quality = raw.clean()
    assert quality["dropped_features"] == {}
    assert quality["unseen_2025_codes"]["road_type"] == 2
    assert list(frame.loc[frame["collision_year"] == 2025, "road_type"].isna()) == [True, True, False]
    assert quality["missing_share"]["road_type"] == 0.4


def test_a_large_vehicle_count_is_a_number_not_a_code(raw):
    add_years(raw, "number_of_vehicles", {2021: ["1"], 2024: ["14"], 2025: ["17"]})
    frame, quality = raw.clean()
    assert list(frame["number_of_vehicles"]) == [1, 14, 17]
    assert quality["dropped_features"] == {}


def test_quality_lists_the_original_codes_of_every_feature_per_year(raw):
    add_years(raw, "road_type", {2021: ["1", "1", "9"], 2025: ["12", "-1"]})
    quality = raw.clean().quality
    assert quality["codes_per_year"]["road_type"] == {"2021": {"1": 2, "9": 1}, "2025": {"12": 1, "missing": 1}}
    # The sine and cosine come from one column, the hour.
    assert set(quality["codes_per_year"]) == {*FEATURES, "hour"} - {"hour_sin", "hour_cos"}
    assert set(quality["missing_share"]) == set(FEATURES)
    assert json.loads(json.dumps(quality)) == quality


def test_quality_gives_the_missing_share_of_every_feature_per_year(raw):
    add_years(raw, "junction_detail", {2021: ["0", "0", "0", "-1"], 2024: ["0", "99"], 2025: ["-1"]})
    shares = raw.clean().quality["missing_share_per_year"]
    assert shares["junction_detail"] == {"2021": 0.25, "2024": 0.5, "2025": 1.0}
    assert shares["month"] == {"2021": 0.0, "2024": 0.0, "2025": 0.0}
    assert set(shares) == set(FEATURES)


def test_quality_gives_the_share_of_collisions_with_a_blank_per_year(raw):
    raw.add("a")
    raw.add("b", road_type="-1", weather_conditions="9")
    raw.add("c", year=2025, time="")
    raw.add("not kept", year=2025, latitude="")
    assert raw.clean().quality["any_missing_share_per_year"] == {"2021": 0.5, "2025": 1.0}


def test_quality_shows_how_the_severity_was_recorded_and_the_frame_does_not(raw):
    raw.add("a", collision_injury_based="0", collision_severity="2")
    raw.add("b", collision_injury_based="0", collision_severity="3")
    raw.add("c", collision_injury_based="1", collision_severity="2")
    raw.add("not known", collision_injury_based="-1", collision_severity="3")
    raw.add("blank", collision_injury_based="", collision_severity="1")
    raw.add("d", year=2025, collision_injury_based="1", collision_severity="3")
    raw.add("not kept", year=2025, collision_injury_based="0", collision_severity="2", latitude="")
    frame, quality = raw.clean()
    assert quality["injury_based_share_per_year"] == {"2021": 0.333333, "2025": 1.0}
    assert quality["serious_share_per_year"] == {
        "all": {"2021": 0.4, "2025": 0.0},
        "injury_based": {"2021": 1.0, "2025": 0.0},
        "other": {"2021": 0.5},
    }
    assert "collision_injury_based" not in frame


def test_a_missing_district_is_counted(raw):
    raw.add("a")
    raw.add("b", year=2022, local_authority_ons_district="-1")
    raw.add("c", year=2022, local_authority_ons_district="")
    raw.add("not kept", year=2022, local_authority_ons_district="-1", latitude="")
    frame, quality = raw.clean()
    assert list(frame["local_authority_ons_district"].isna()) == [False, True, True]
    assert quality["rows_without_district"] == NO_ROWS | {"2022": 2}


def test_the_readme_gives_the_reason_for_every_column_left_out():
    readme = (REPO_ROOT / "data" / "README.md").read_text(encoding="utf-8")
    missing = [pattern for pattern, reason in EXCLUDED.items() if f"| `{pattern}` | {reason} |" not in readme]
    assert missing == []
    assert "severity" in EXCLUDED["number_of_casualties"]


def test_an_unexpected_severity_stops_the_run(raw):
    raw.add("a", collision_severity="-1")
    with pytest.raises(ValueError, match="collision_severity"):
        raw.clean()
