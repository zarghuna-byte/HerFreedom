# Methodology

How SheRoute gets from data to what it shows. The numbers here are results, and each one names its place in the file that it comes from. A test compares them with the files, so they cannot go out of date unnoticed. The settings of the methods, such as distances and minimum counts, are listed in [architecture.md](architecture.md#settings-of-the-methods).

## The rule for everything

SheRoute describes what is recorded. It does not judge a place.

- **No verdict.** No route, street or area is called safe or unsafe, and there is no safety score.
- **Missing data is not shown as good news.** A street without a mapped street light is "not mapped", not "unlit" and not "lit". No reports does not mean lower risk. There is one exception, [in the search for ways](#comparing-routes): a street where nobody mapped a walkway counts halfway between a street with one and a street that is marked as having none. The comparison after that counts only what is mapped.
- **Each result says how much is known.** Under "Why am I seeing this?" or beside the result stand the source, the date, how complete the data is, and what is missing.
- **Completeness is rounded down,** so that it never looks better than it is.

## Comparing routes

The street network of Leeds comes from OpenStreetMap and is saved in the project. There is one network for walking and one for driving.

```mermaid
flowchart LR
  A[Start, destination and what matters to her] --> B[Nearest street to each end]
  B --> C[Search for several ways, each for another aim]
  C --> D[Leave out ways that are nearly the same or much longer]
  D --> E[Measure each way: time, past collisions, mapped infrastructure, reports]
  E --> F[Put them in order by her weights, and show every number]
```

In words:

1. SheRoute looks for the nearest street to the start and to the destination. When one is too far from any street, or outside Leeds, it says so and compares nothing.
2. It searches the network with Dijkstra's method, which finds the way with the lowest total cost. It does this several times, and what a metre costs is different each time:
   - **Shortest:** every metre counts the same.
   - **Infrastructure:** a metre costs more on a street without a mapped walkway and without a hospital, clinic, police station or transport stop close by. When driving, only these places count.
   - **Balanced:** the same, but half as strong.
   - **Fewer past collisions:** a street with past injury collisions close to it counts as longer, at most as double.
3. Ways that look the same on a map become one option. A way that is much longer than the shortest one is left out.
4. Each option gets a time, its length, directions, and facts: past collisions within a corridor along the way, how much of it has a mapped walkway, which places are close by and which public reports are near it.

### The order of the options

There is no safety score. She gives each of four things a weight, from "not used" to "matters most": travel time, past road collisions, mapped infrastructure and verified community reports.

1. For each thing, every option gets its **gap** to the best option of this comparison. The best one has no gap. For time and collisions, the gap is how much more the option has, as a share of the best. Half of the gap for collisions comes from all records, and half from the fatal and serious ones. For infrastructure, it is the difference between the two shares.
2. The gap times the weight, divided by the sum of the weights, gives **points**. The option with the fewest points comes first.
3. A small difference counts as none, because it can be chance or rounding. When the first two are very close, the page says that it is a close call.
4. **What is not known counts for nobody.** Without the collision records, collisions do not count for any option. Community reports count only when there are enough verified ones in all of Leeds. Below that, a difference says more about who sends reports than about a street.

The page shows the gap and the points of every option. The points compare these options with each other, and nothing else.

**What the collisions mean.** They are injury collisions in traffic that the police recorded. A busy street has more of them because more people use it, and nobody counted how many. They say nothing about harassment and do not predict anything. The three models of the [study](#uk-road-collision-study) do not change the order: K-Means groups and unusual records are only mentioned beside a route, and the random forest is not used, because it is too weak.

**Lighting never changes the order.** Too little of it is mapped. It is shown next to a route.

A street whose walkway is not mapped gets half of the credit, between "yes" and "no". Walking time uses one walking speed. Driving time uses the speed limit on the map, or the average limit for that kind of road where none is mapped. It leaves out traffic.

How much the map knows:

| Number | Value | Place in `data/geographic/manifest.json` |
|---|---|---|
| Pieces of street in the walking network, each direction counted | 180,942 | `counts.walk_edges` |
| Pieces of street in the driving network, each direction counted | 48,843 | `counts.drive_edges` |
| Share of the walking network where the map says if there is a walkway | 11.31% | `coverage.walkway` |
| Share of the walking network where the map says if there is street lighting | 15.116% | `coverage.lit` |
| Hospitals | 14 | `counts.hospital` |
| Clinics | 23 | `counts.clinic` |
| Police stations | 9 | `counts.police` |
| Pharmacies | 105 | `counts.pharmacy` |
| Transport stops | 2,125 | `counts.transport` |
| Fire stations | 8 | `counts.fire_station` |

So for most streets, both the walkway and the lighting are unknown.

## Community reports

A report has a kind, a day, a part of the day and a square on the map. SheRoute never stores the exact point. The square is about as large as a few blocks of houses.

- A person, the moderator, reads each report before anybody else can see it.
- Some kinds are sensitive: harassment and worrying conditions. They appear only when several of them are in the same square, and not before the month after the decision. This makes it harder to tell from a new entry who sent it, or on which day.
- The public sees the kind, the square, the month, the part of the day, and whether a moderator checked it against a second source.

### Groups of reports ("hotspots")

When there are enough public reports, the Safety Map looks for groups with K-Means. This method sorts points into a given number of groups. SheRoute tries several numbers and keeps the best one, measured with the silhouette, a score for how clearly groups stand apart.

K-Means always finds groups, also where there are none. So a group is shown only when all of this is true:

- The groups are clearly separate from each other.
- The group has enough reports.
- It fits into a small circle, and nearly all reports around it are inside that circle.

There is one exception. K-Means makes at least two groups, so it cannot find that nearly all reports are in one place. When no group passes, SheRoute looks at all reports together as one group. Then the first rule does not apply, but the other two do.

Otherwise the page says: "No clear concentration in the reports. That does not mean lower risk." A group is a pattern in the reports, not proof about a place. Busy places get more reports because more people pass there.

[limitations.md](limitations.md#groups-of-reports) says how often this search misses a group or shows a false one.

## Rumi, the helper

Rumi is a list of prepared questions and answers in [rumi_kb.json](../backend/content/rumi_kb.json). It is not a language model. It cannot make up an answer, and it cannot understand everything.

1. First, Rumi looks for words about danger, violence or self-harm, in English, Roman Urdu, Urdu and Pashto. When it finds them, the emergency numbers come first. After words about violence or self-harm, support services from the checked list follow, all of them open day and night.
2. Otherwise it compares the message with its questions. It counts the words they share and gives rare words more weight (TF-IDF with cosine similarity).
3. When one question is close enough, Rumi gives its answer. When one is only a little close, it asks if you meant that question.
4. When nothing fits, it says that it does not know, and shows the emergency numbers.
5. When she has compared routes, a question about them is answered with the numbers on her screen. The page sends these numbers with the question, without any place, and the server does not keep them.

## UK road-collision study

**UK road-collision study. Not about harassment or personal safety.**

This is a separate piece of work about machine learning. Its models play no part in the order of routes. SafeRoute and the Safety Map use only the records that it cleaned. It has its own page, "The three models" under Insights, and five [notebooks](../notebooks) that go through it step by step. [data/README.md](../data/README.md) describes the cleaning and every method in detail.

The records are STATS19, the police records of road collisions in Great Britain in which someone was hurt.

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Collisions used | 513,748 | `dataset.collisions` |
| Collisions to learn from (2021 to 2023) | 311,298 | `classifier.year_sets.0.collisions` |
| Collisions to choose the settings (2024) | 100,927 | `classifier.year_sets.1.collisions` |
| Collisions for the final test (2025) | 101,523 | `classifier.year_sets.2.collisions` |
| Details that are filled in | 99.0% | `dataset.evidence.coverage` |

### Can a model tell how severe a collision was?

The question is which severity the police recorded: fatal, serious or slight. The models read details such as the hour, the type of road, the weather and the kinds of vehicles. Details that would give the answer away, and personal details, are left out.

The years are kept apart, so that the test is honest: the models learn from the oldest years, the settings are chosen on the next one, and the last year is used only for the final scores.

The main score is **macro-F1**. It goes from zero to one, and it is high only when a method finds most collisions of each severity and is usually right when it names one. **Balanced accuracy** is the share of collisions that a method finds, averaged over the three severities.

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Random forest: macro-F1 | 0.396 | `classifier.models.random_forest.macro_f1` |
| Logistic regression: macro-F1 | 0.344 | `classifier.models.logistic_regression.macro_f1` |
| Always the most common severity: macro-F1 | 0.283 | `classifier.models.majority_class.macro_f1` |
| Random forest: balanced accuracy | 0.484 | `classifier.models.random_forest.balanced_accuracy` |
| Logistic regression: balanced accuracy | 0.501 | `classifier.models.logistic_regression.balanced_accuracy` |
| Always the most common severity: balanced accuracy | 0.333 | `classifier.models.majority_class.balanced_accuracy` |
| Fatal collisions that the forest found | 36% | `classifier.models.random_forest.per_class.0.recall` |
| Share of its "fatal" answers that were right | 6.2% | `classifier.models.random_forest.per_class.0.precision` |

The comparison of the two models favours the forest a little. The forest could choose from six settings, and the best one was at the edge of what was tried. Logistic regression had one fixed setting.

**The model is weak.** It is better than both simple methods on macro-F1, but it cannot reliably tell which severity the police recorded. When it says "fatal", it is nearly always wrong. Nobody should use it for a decision.

**Severity over the years needs care.** The police can choose a severity, or enter the injuries so that the severity follows from them. Records made in the second way are called serious more often, and their share has grown. So a rise in serious collisions does not have to mean that collisions became worse.

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Recorded in the second way, 2021 | 49.6% | `data_quality.injury_based_share_per_year.2021` |
| Recorded in the second way, 2025 | 86.5% | `data_quality.injury_based_share_per_year.2025` |
| Serious collisions, 2021 | 21.1% | `data_quality.serious_share_per_year.all.2021` |
| Serious collisions, 2025 | 24.8% | `data_quality.serious_share_per_year.all.2025` |

### Groups of collisions in one city

K-Means also sorts the collisions in Leeds from 2021 to 2024 into groups. Collisions from 2025 then show if the centres say anything about later ones.

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Collisions in Leeds | 5,903 | `hotspots.collisions` |
| Groups with the best silhouette | 13 | `hotspots.choice.chosen` |
| Collisions in 2025 | 1,395 | `hotspots.nearby_check.collisions` |
| What counts as close to a centre, in metres | 500 | `hotspots.nearby_check.distance_m` |
| Share of these close to a centre | 5.8% | `hotspots.nearby_check.share` |
| The same for places picked at random, on average | 8.0% | `hotspots.nearby_check.random_points.mean_share` |

**The groups are weak too.** Their centres did worse than the average random pick from earlier collisions, but not by a clear margin. The groups run into each other, and other numbers of groups do almost as well. A centre is the middle of a large area, not a spot.

### Unusual records

An Isolation Forest marks the records that differ most from the others. How many it marks is a setting, not a finding.

**Unusual means rare in the records. It does not mean dangerous.**

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Records marked as unusual | 5,138 | `anomalies.flagged` |
| Share of the records, which is the setting | 1% | `anomalies.contamination` |
| Unusual records that two runs have in common, on average | 67% | `anomalies.repeat_check.mean_overlap` |

The method uses chance, so another start marks partly other records. So a condition, such as a kind of vehicle, is named only when it stands out in every one of several runs.

## When the data changes

`make geo` makes a new map snapshot, and `make ml` runs the study again. After that, `make test` fails when a number in this document is not the one in the file any more. Correct the table, and read the text around it again: the words must still fit the new numbers. [The README](../README.md) has the commands.
