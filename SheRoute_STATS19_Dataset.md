# SheRoute — STATS19 Dataset

Yes! Let's use the **same STATS19 dataset recommended for UrbanShield** as SheRoute's initial machine-learning dataset. No need to find a new dataset.

## Main dataset: UK STATS19 Road Safety Data

**Official UK Department for Transport dataset**

# STATS19

Contains police-recorded personal-injury road collisions in Great Britain, including collision circumstances, vehicles and casualties.

**Open government data**

**Download here:**

[Download STATS19 — Official dataset and CSV files](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data?utm_source=chatgpt.com)

## Which files should you download?

I recommend starting with **2021–2025**, rather than downloading the entire historical archive.

| File | What we use it for |
|---|---|
| Collisions | Location, date, time, road and weather conditions |
| Vehicles | Vehicle-related information |
| Casualties | Casualty characteristics and injury severity |

Download the three CSV files for each year from the official page. The latest full validated year listed is 2025.

## Supporting resources

- [STATS19 download and processing tutorial](https://docs.ropensci.org/stats19/articles/stats19.html?utm_source=chatgpt.com)
- [STATS19 documentation](https://itsleeds.github.io/stats19/index.html?utm_source=chatgpt.com)
- [OSMnx road-network data and documentation](https://osmnx.readthedocs.io/en/stable/?utm_source=chatgpt.com)

## Important for SheRoute

STATS19 contains **road collision data, not women's harassment or gender-based safety reports**. We'll use it for:

- Random Forest collision-severity experiments.
- K-Means accident hotspot detection.
- Isolation Forest anomaly experiments.
- Historical road-collision analysis.
- Road-network and route comparisons.

We'll clearly label these as road-safety indicators, not predictions of women's personal safety. SheRoute's women's safety features will be built around the data we can actually verify, including mapped facilities and infrastructure.

**My recommendation:** Download the 2021–2025 collision, vehicle and casualty CSVs first. This gives us the same reproducible ML foundation while keeping SheRoute's claims scientifically honest.
