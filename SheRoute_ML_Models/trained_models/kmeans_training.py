"""Presentation reference: the K-Means fitting step used for Leeds collision locations.

Do not run this fragment for the presentation. The real saved model is at
../../models/leeds_kmeans.joblib and was produced by backend/ml/train_hotspots.py.
"""

from sklearn.cluster import KMeans

# leeds_coordinates_metres contains projected easting/northing for collision rows from 2021–2024.
# The selected k=13 was chosen from a silhouette search over k=4 through k=20.
kmeans = KMeans(n_clusters=13, n_init=100, random_state=42)
kmeans.fit(leeds_coordinates_metres)  # the clustering fit call; no severity labels are supplied
