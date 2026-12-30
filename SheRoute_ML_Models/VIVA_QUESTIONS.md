# Likely viva questions and simple answers

1. **What is supervised learning?**
   It learns from examples that include the answer. Random Forest learns from collision context paired with recorded severity.

2. **What is unsupervised learning?**
   It looks for patterns without a target answer. K-Means groups locations, and Isolation Forest flags unusual records.

3. **What does the Random Forest predict?**
   It predicts which severity category—Fatal, Serious or Slight—was recorded for an injury collision. It does not predict a future collision.

4. **Why did SheRoute use Random Forest?**
   On the chosen primary metric, macro-F1, it scored 0.3962 on the 2025 holdout. That was higher than Logistic Regression's 0.3443 and the most-frequent baseline's 0.2830. Its performance is still weak.

5. **Why use 100 trees?**
   The saved selected model has 100 trees. Combining many trees can give more stable results than relying on a single tree. The tree count was part of the training setup, not a claim that 100 is always best.

6. **What does `class_weight="balanced_subsample"` do?**
   It adjusts each tree's training sample weights so rare severity classes matter more. It does not create new fatal examples or guarantee good fatal predictions.

7. **What is macro-F1?**
   F1 combines precision and recall. Macro-F1 calculates F1 for Fatal, Serious and Slight, then averages the three equally.

8. **What is balanced accuracy?**
   It is the average recall across classes. Each severity gets equal weight, so the large Slight class does not dominate it.

9. **Why is the Random Forest result weak?**
   Severity classes are imbalanced, some input fields are missing, and police recording practice changed over the years. Fatal precision is 0.0620, which is especially weak.

10. **What is the confusion matrix?**
    It counts correct and incorrect predictions for each actual severity. Its diagonal contains correct predictions; off-diagonal cells show which classes were confused.

11. **What is K-Means?**
    It is an unsupervised algorithm that assigns each location to its nearest cluster centre.

12. **Why were 13 K-Means clusters selected?**
    The experiment compared k from 4 through 20. Thirteen had the highest silhouette score in that tested range, 0.3951. It is the best score in that search, not proof that Leeds has 13 natural areas.

13. **What does a silhouette score of 0.3951 mean?**
    Silhouette measures whether points are closer to their own cluster than to another cluster. A score around 0.40 indicates modest separation and overlapping groups.

14. **Why use British National Grid coordinates for K-Means?**
    Easting and northing are both measured in metres. Euclidean distance then represents straight-line geographic distance more appropriately than raw latitude/longitude degrees.

15. **Are K-Means clusters danger zones?**
    No. They group historical collision locations. They are not harassment hotspots, danger boundaries or personal-safety ratings.

16. **What does Isolation Forest return?**
    Scikit-learn returns `1` for a normal record and `-1` for a record it flags as an anomaly.

17. **Why is contamination 0.01 not accuracy?**
    It is a setting that asks the algorithm to flag about one percent of records. There are no verified anomaly labels here to calculate accuracy.

18. **Does an anomaly mean a dangerous event?**
    No. It means the recorded feature combination was unusual to the fitted model. It might be harmless, and the method does not forecast a collision.

19. **Why are the three model results not directly comparable?**
    Random Forest is scored against known severity labels, K-Means uses a geometric separation score, and Isolation Forest has no labelled anomaly truth. These measure different things.

20. **How were the example inputs prepared?**
    The Random Forest and Isolation Forest scripts use complete feature rows from the existing cleaned STATS19 data. They pass those rows through the fitted encoder saved with each model. The severity target is not included in the Random Forest input, and the Isolation Forest examples match the saved anomaly flags.

21. **Do any of these models predict harassment or women's safety?**
    No. STATS19 records police-reported injury road collisions. It does not record harassment or personal safety incidents.

22. **How can these models support SheRoute?**
    They can explain historical road-collision patterns and add context for exploration. They cannot produce a personal-safety score or prove that a route is safe.
