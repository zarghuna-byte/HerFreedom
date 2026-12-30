"""Presentation reference: the Isolation Forest fitting step used in SheRoute.

Do not run this fragment for the presentation. The real saved model is at
../../models/isolation_forest.joblib and was produced by backend/ml/evaluate.py.
"""

from sklearn.ensemble import IsolationForest

# collision_context_encoded is produced by SheRoute's fitted preprocessing encoder.
# Severity is not supplied; the 1% contamination is a chosen flag fraction, not accuracy.
isolation_forest = IsolationForest(n_estimators=300, contamination=0.01, random_state=42, n_jobs=1)
isolation_forest.fit(collision_context_encoded)  # the anomaly model's fit call
