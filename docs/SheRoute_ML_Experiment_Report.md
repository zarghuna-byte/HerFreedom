# SheRoute: UK STATS19 Machine-Learning Experiment Report

**BS Data Science semester project · Experiment generated 29 December 2026**
**Scope:** Great Britain police-recorded injury road collisions; Leeds geographic clustering.

> STATS19 describes road collisions. It does not record women's harassment or personal safety incidents. No result here establishes that a place is dangerous or predicts whether a collision will happen.

## 1. Abstract

This report evaluates the existing SheRoute experiments on the Department for Transport's STATS19 collision, vehicle and casualty data for 2021–2025. The cleaned analysis set contains 513,748 collision records. A Random Forest trained on 2021–2023 and selected using 2024 achieved 0.3962 macro-F1 and 0.4841 balanced accuracy on the untouched 2025 holdout. It improves macro-F1 over a most-frequent baseline by 0.1132 and balanced accuracy by 0.1508. Logistic regression scores 0.3443 macro-F1, and its 0.5006 balanced accuracy is higher than the forest's. Fatal-class precision remains 0.0620. K-Means selected 13 Leeds clusters by maximum silhouette among k=4…20 (0.3951), a modest separation score. Isolation Forest flagged 5,138 records (1%, its configured contamination). These findings support an educational research dashboard, not personal-safety or route decisions.

## 2. Introduction and research objectives

The objective is to demonstrate three distinct learning tasks using one public road-safety dataset: supervised classification of recorded collision severity, unsupervised grouping of Leeds collision coordinates, and unsupervised detection of unusual record patterns. Evaluation is temporal for the classifier and cluster selection uses only 2021–2024. The report asks what the measured performance supports, where errors occur, and which limitations prevent stronger claims.

## 3. Dataset source and description

Source: [UK Department for Transport, Road Safety Open Data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data). The supplied data package contains annual collision, vehicle and casualty tables. This run covers **Great Britain** (not Northern Ireland), 2021 through 2025. After cleaning, 513,748 collision rows remain. The final 2025 holdout has 101,523 records: 1,453 fatal (1.43%), 25,190 serious (24.81%), and 74,880 slight (73.76%). The target distribution is substantially imbalanced.

The data are police-recorded collisions in which someone was injured. Counts are not exposure-adjusted: there are no trip, traffic-volume or population denominators. The source is licensed under the Open Government Licence v3.0.

## 4. Data preprocessing and cleaning

The pipeline in `backend/ml/clean.py` reads annual files, standardises schemas, joins vehicle and casualty summaries by collision index, removes duplicate collision keys, excludes missing or implausible coordinates, and derives contextual features. The saved quality report records exclusions and missingness. Missing feature values are imputed using training-derived most-frequent values; categorical values are one-hot encoded. Encoder fitting happens on the training partition and then transforms tune/test rows, avoiding preprocessing leakage.

The classifier excludes casualty-level variables that disclose consequences and uses contextual collision fields (for example time, road, weather, light, speed limit, vehicle count and involvement indicators). Some included context, especially pedestrian involvement, is closely tied to collision outcome and may be recorded contemporaneously; this makes the task retrospective severity classification, not a pre-event forecast. The feature list and leakage exclusions are in the saved results and `backend/ml/clean.py`.

## 5. Exploratory data analysis

The 2025 class mix is 1.4% fatal, 24.8% serious, and 73.8% slight. This imbalance makes accuracy alone misleading. Across the modelling feature fields, 99.01% of values are filled in on average; the most frequently missing field is pedestrian crossing nearby (4.7%). This average does not mean each field has the same completeness. See `data_quality` in `data/processed/ml_results.json` for year and field detail.

The dataset's severity recording practice changes over time and among forces. The saved quality notes flag this shift; it can create temporal distribution changes independent of underlying collision circumstances. The study's use of a temporal holdout exposes, rather than removes, this limitation.

## 6. Random Forest methodology

The task is to classify the recorded target as fatal, serious or slight. Split: train on 2021–2023 (311,298), choose among six predeclared forest configurations on 2024 (100,927), and evaluate once on 2025 (101,523). The selected model uses 100 trees, `max_depth=None`, and `max_features=0.3`, with fixed settings `class_weight=balanced_subsample`, `min_samples_leaf=20` and `random_state=42`. No hyperparameter choice uses 2025. The saved experiment also compares logistic regression and a most-frequent DummyClassifier. The metric prioritised during tuning is macro-F1; balanced accuracy and per-class metrics are reported on the test set.

## 7. Random Forest evaluation and interpretation

| Recorded class | Precision | Recall | F1 | Support | Share |
|---|---:|---:|---:|---:|---:|
| Fatal | 0.0620 | 0.3627 | 0.1058 | 1,453 | 1.43% |
| Serious | 0.3251 | 0.4878 | 0.3902 | 25,190 | 24.81% |
| Slight | 0.8158 | 0.6017 | 0.6926 | 74,880 | 73.76% |
| **Macro average** | **0.4010** | **0.4841** | **0.3962** | **101,523** | **100%** |
| **Weighted average** | **0.6833** | **0.5700** | **0.6091** | **101,523** | **100%** |

The micro precision/recall/F1 for single-label multiclass classification are each **0.5700** (equal to accuracy). Balanced accuracy is the unweighted mean class recall, 0.4841. The hardest category is fatal: F1 is 0.1058 and precision only 0.0620. Serious is also difficult (F1 0.3902); slight is classified better but recall is only 0.6017.

![Confusion matrix](figures/random_forest_confusion.png)

Rows are recorded truth and columns are model output. Fatal false negatives: 926/1,453 (63.7%), mostly predicted serious (675) or slight (251). Fatal false positives: 7,978 predictions among non-fatal records (2,983 serious and 4,995 slight); only 527 of 8,505 fatal predictions are correct (6.2%). Serious false negatives total 12,902/25,190 (51.2%), including 9,919 assigned slight. Slight false negatives total 29,827/74,880 (39.8%), split between serious (24,832) and fatal (4,995). This confusion is consequential for a severity label and argues against operational use.

Permutation importance on a reproducible 20,000-row sample of the 2025 holdout shuffles each original feature before encoding, with 10 repeats. The largest measured macro-F1 drops are number of vehicles (0.0357), pedestrian hurt/involved (0.0308), motorcycle involved (0.0180), and bicycle involved (0.0078). These are predictive associations, not causal effects. A positive value means the score fell after shuffling; it does not show that changing a feature would change severity.

![Permutation importance](figures/permutation_importance.png)

The scores are limited by severe class imbalance, the weak fatal precision, coarse/missing contextual fields, recording-practice changes, and the fact that severity reflects post-collision police coding. Macro-F1 0.3962 means class-balanced performance is weak; balanced accuracy 0.4841 is below 0.5. The forest favours slight-class precision while missing many slight cases and producing many false fatal alarms.

## 8. Baseline comparison

| Model | Macro-F1 | Balanced accuracy | Δ macro-F1 vs most frequent | Δ balanced accuracy vs most frequent |
|---|---:|---:|---:|---:|
| Random Forest | 0.3962 | 0.4841 | +0.1132 | +0.1508 |
| Logistic regression | 0.3443 | 0.5006 | +0.0613 | +0.1673 |
| Most-frequent DummyClassifier | 0.2830 | 0.3333 | 0 | 0 |

![Model comparison](figures/model_comparison.png)

The forest wins on macro-F1, the tuning objective, but logistic regression has higher balanced accuracy by 0.0165. The most-frequent baseline gets all slight cases correct and misses all fatal and serious cases. A side check that keeps "missing" as its own category instead of imputing gives the forest 0.4011 macro-F1 and 0.4874 balanced accuracy; it does not replace the main result. Beating these baselines does not make the forest a reliable severity estimator.

## 9. K-Means methodology and cluster analysis

Leeds collisions from 2021–2024 (5,903 records) were clustered using British National Grid easting/northing in metres. Coordinates were not standardised: both axes share the same unit and scale, so Euclidean distance represents straight-line ground distance. For each k from 4 through 20, K-Means used 100 initialisations; the k with the highest training-period silhouette was selected. Across 5 random seeds the partition had a mean adjusted Rand index of 0.9915 (lowest 0.9809), so the grouping is stable once k is fixed. **k=13** won with 0.3951; the next best was k=12 at 0.3915. Thus 13 is the observed maximum under this search, not a claim that 13 natural groups exist. The score indicates modest separation.

![Silhouette selection](figures/kmeans_selection.png)

The model reports cluster centres, per-cluster counts and distributions in the dashboard and saved results. Fatal-or-serious shares across groups are 26.6% to 36.8%, but they are not comparable across areas or with the national figures because of changes in how Leeds police recorded severity and because small groups are volatile. Cluster sizes range from 159 to 1,395 for the fitted groups, and the half-radius around each centre spans 1.3 to 3.3 km; see the chart below. On the 2025 Leeds collisions (1,395 records), 5.8% were within 500 m of a centre, compared with an average of 8.0% for 13 randomly chosen earlier collisions across 100 draws; 82 of 100 random picks did at least as well as the centres. K-Means partitions every point even if no meaningful groups exist. It uses straight-line distance and does not account for road connectivity, barriers, traffic volume, population, or exposure. Cluster boundaries are not danger boundaries.

![Leeds cluster sizes](figures/kmeans_cluster_sizes.png)

## 10. Isolation Forest methodology and anomaly analysis

Isolation Forest uses the contextual encoded fields, with contamination fixed at **0.01**. This is a chosen alert fraction, not an estimated natural prevalence. Across 513,748 records in all five years, it flags 5,138 (1.00%). The pipeline compares flagged and overall feature-condition shares and repeats fits across five random seeds; mean overlap is 0.669, indicating sensitivity to random initialisation. Among the conditions that pass the pipeline's repeated minimum-count (at least 100 flagged records) and enrichment (at least 2× the overall share in all 5 seeds) checks, bus/coach involvement appears in 25.3% of flagged records versus 2.9% overall; HGV involvement is 22.5% versus 3.2%; one-way streets 15.8% versus 2.2%. These are descriptive associations. They do not establish causes. Blanks were imputed first: 5.8% of flagged records had a blank detail versus 11.5% of all records, while answers such as "other" or "unknown" appear in 25.3% versus 10.4%.

Representative safe examples are aggregate patterns, not individual case narratives: bus/coach involvement and HGV involvement are over-represented in flagged records. No personal or identifying fields are used in examples. A flag means a combination of recorded attributes was uncommon to the fitted model. It is not necessarily an error, dangerous event, severe collision, or future warning. Missing/“unknown” categories and dataset composition influence results; changes across years can alter which records appear unusual.

## 11. Model comparison

The models answer different questions and their scores are not directly comparable: Random Forest is supervised and evaluated on a held-out year; K-Means is selected using internal geometric separation; Isolation Forest has no ground-truth anomaly labels and uses a fixed contamination fraction. No single “best model” ranking is scientifically appropriate. The Random Forest's supervised metrics are the only direct predictive evaluation here.

## 12. Integration into SheRoute

Risk Intelligence loads saved metrics and filtered collision rows through the backend. The Leeds map overlays collision records and cluster centres with year, cluster and anomaly filters. Model artifacts are saved under `models/`; requests do not retrain. The UK collision study is kept separate from Leeds community reports, facilities and route data. No model output is used to claim a route or person is safe.

## 13. Limitations and ethical considerations

- The data cover police-recorded injury collisions in Great Britain, not all incidents and not Northern Ireland.
- Reporting, severity coding and missingness vary across place and time; the 2021–2025 window includes changes in recording practice.
- No exposure denominators are available, so counts and clusters cannot be interpreted as per-trip risk.
- The classifier predicts recorded severity using contemporaneous contextual features, including involvement indicators. It is retrospective and not a pre-collision forecast.
- Fatal-class precision is 6.2%; wrong severity labels can be serious. Do not use this model for decisions.
- K-Means imposes round, distance-based partitions that ignore roads and barriers. Isolation Forest has no labelled anomaly ground truth and contamination fixes the flagged share.
- Collision data say nothing about harassment, gender-based violence, or women's personal safety. Correlation and clustering do not prove causation or danger.
- Leeds community reports and facilities are separate data products and must not be merged with STATS19.

## 14. Reproducibility and implementation instructions

From the repository root, install project dependencies, then run:

```sh
make ml
.venv/bin/python docs/generate_ml_report_figures.py
```

`make ml` downloads the official annual CSVs, performs cleaning and joins, trains the models, writes `data/processed/ml_results.json`, `data/processed/collision_explorer.parquet`, and saved model artifacts. Figures are regenerated from the resulting JSON by the script above. The 2025 holdout is never used for hyperparameter selection. The published snapshot in this report was generated 2026-12-29; rerunning with newer source files may change the values. Model artifacts are git-ignored and must be generated locally for inference.

## 15. Conclusion

The implementation demonstrates real supervised, clustering and anomaly-detection experiments. The Random Forest outperforms the most-frequent baseline on macro-F1 but remains weak, especially for fatal collisions; logistic regression has better balanced accuracy. The 13-cluster Leeds solution is the best silhouette choice within the stated search, but its moderate score and exposure limitations preclude danger claims. Isolation Forest produces reproducible-enough descriptive flags under a deliberately fixed 1% contamination setting, without ground-truth validation. The defensible outcome is a transparent teaching and exploration interface, not a safety prediction service.

## 16. References

1. UK Department for Transport. [Road Safety Open Data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data). STATS19 collision, vehicle and casualty data.
2. scikit-learn developers. [RandomForestClassifier](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.RandomForestClassifier.html), [KMeans](https://scikit-learn.org/stable/modules/generated/sklearn.cluster.KMeans.html), [IsolationForest](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.IsolationForest.html), and [model evaluation](https://scikit-learn.org/stable/modules/model_evaluation.html).
3. SheRoute implementation and experiment outputs: `backend/ml/`, `backend/schemas/ml.py`, and `data/processed/ml_results.json`.
