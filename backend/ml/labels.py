"""The names of the details and of their codes, in one place.

UK road-collision study. Not about Peshawar and not about harassment.
"""

from backend.ml.clean import FLAGS

MANY_VEHICLES = 4  # this many vehicles or more count as one condition

# The official labels in the data guide. See data/README.md.
SEVERITY_LABELS = {1: "Fatal", 2: "Serious", 3: "Slight"}
LIGHT_LABELS = {
    1: "Daylight",
    4: "Darkness - lights lit",
    5: "Darkness - lights unlit",
    6: "Darkness - no lighting",
    7: "Darkness - lighting unknown",
}
WEATHER_LABELS = {
    1: "Fine no high winds",
    2: "Raining no high winds",
    3: "Snowing no high winds",
    4: "Fine + high winds",
    5: "Raining + high winds",
    6: "Snowing + high winds",
    7: "Fog or mist",
    8: "Other",
}
HOUR_LABELS = {hour: f"{hour:02}:00 to {hour:02}:59" for hour in range(24)}
MONTH_LABELS = {
    1: "January", 2: "February", 3: "March", 4: "April", 5: "May", 6: "June", 7: "July", 8: "August",
    9: "September", 10: "October", 11: "November", 12: "December",
}
VALUE_LABELS: dict[str, dict[int, str]] = {
    "hour": HOUR_LABELS,
    "month": MONTH_LABELS,
    "light_conditions": LIGHT_LABELS,
    "weather_conditions": WEATHER_LABELS,
    "number_of_vehicles": {1: "1", 2: "2", 3: "3", MANY_VEHICLES: f"{MANY_VEHICLES} or more"},
    "day_of_week": {
        1: "Sunday", 2: "Monday", 3: "Tuesday", 4: "Wednesday", 5: "Thursday", 6: "Friday", 7: "Saturday",
    },
    "speed_limit": {limit: f"{limit} mph" for limit in range(20, 71, 10)},
    "first_road_class": {1: "Motorway", 2: "A(M)", 3: "A", 4: "B", 5: "C", 6: "Unclassified"},
    "road_type": {
        1: "Roundabout",
        2: "One way street",
        3: "Dual carriageway",
        6: "Single carriageway",
        7: "Slip road",
        12: "One way street/Slip road",
    },
    "junction_detail": {
        0: "Not at junction or within 20 metres",
        13: "T or staggered junction",
        16: "Crossroads",
        17: "Junction with more than four arms (not roundabout)",
        18: "Using private drive or entrance",
        19: "Other junction",
    },
    "pedestrian_crossing": {
        0: "No physical crossing facility within 50m",
        11: "Human crossing control by school crossing patrol",
        12: "Human crossing control by other authorised person",
        13: "Zebra crossing",
        14: "Pedestrian light crossing (pelican or puffin or toucan or similar)",
        15: "Pedestrian phase at traffic signal",
        16: "Footbridge or subway",
        17: "Central refuge - no other controls",
    },
    "road_surface_conditions": {
        1: "Dry",
        2: "Wet or damp",
        3: "Snow",
        4: "Frost or ice",
        5: "Flood over 3cm. deep",
        6: "Oil or diesel",
        7: "Mud",
    },
    "urban_or_rural_area": {1: "Urban", 2: "Rural"},
    **dict.fromkeys(FLAGS, {0: "No", 1: "Yes"}),
}
FEATURE_LABELS = {
    **dict.fromkeys(("hour", "hour_sin", "hour_cos"), "Hour of the day"),
    "month": "Month",
    "number_of_vehicles": "Number of vehicles",
    "day_of_week": "Day of the week",
    "speed_limit": "Speed limit",
    "first_road_class": "Class of road",
    "road_type": "Type of road",
    "junction_detail": "Type of junction",
    "pedestrian_crossing": "Pedestrian crossing nearby",
    "light_conditions": "Light",
    "weather_conditions": "Weather",
    "road_surface_conditions": "Road surface",
    "urban_or_rural_area": "Urban or rural area",
    "involves_pedestrian": "Pedestrian hurt",
    "involves_cycle": "Bicycle involved",
    "involves_motorcycle": "Motorcycle involved",
    "involves_hgv": "Heavy goods vehicle involved",
    "involves_bus": "Bus or coach involved",
}
