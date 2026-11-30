
from pathlib import Path

import joblib
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "models"

# New models take priority.
MODEL_PATHS = {
    "ASL": MODEL_DIR / "svara_asl_kaggle.joblib",
    "ISL": MODEL_DIR / "svara_isl_kaggle.joblib",
}

# Starting threshold, not a guarantee of accuracy.
CONFIDENCE_THRESHOLD = 0.70


def parse_hand(landmarks):
    """Convert 21 browser landmarks into a NumPy array."""
    if not isinstance(landmarks, list) or len(landmarks) != 21:
        raise ValueError("Each hand must contain 21 landmarks")

    points = np.array(
        [[p["x"], p["y"], p["z"]] for p in landmarks],
        dtype=np.float32
    )

    if not np.isfinite(points).all():
        raise ValueError("Invalid landmark coordinates")

    return points


def normalize_asl(hands):
    """
    ASL model: 63 features from exactly one hand.
    Matches the Colab training extractor.
    """
    if len(hands) != 1:
        raise ValueError("ASL model expects one hand")

    points = parse_hand(hands[0])
    wrist = points[0].copy()

    scale = np.linalg.norm(
        points[9, :2] - wrist[:2]
    )
    scale = max(float(scale), 1e-6)

    return ((points - wrist) / scale).flatten()


def normalize_isl(hands):
    """
    ISL model: 126 features, up to two hands.

    Sort hands by wrist X coordinate, use the
    first hand's wrist and scale as reference,
    and pad a missing hand with zeros.

    Matches the Colab training extractor.
    """
    if not 1 <= len(hands) <= 2:
        raise ValueError("ISL expects one or two hands")

    points_list = [parse_hand(h) for h in hands]

    points_list.sort(
        key=lambda points: float(points[0, 0])
    )

    reference = points_list[0][0].copy()

    scale = np.linalg.norm(
        points_list[0][9, :2] - reference[:2]
    )
    scale = max(float(scale), 1e-6)

    features = []

    for points in points_list:
        normalized = (points - reference) / scale
        features.extend(normalized.flatten())

    while len(features) < 126:
        features.extend([0.0] * 63)

    return np.asarray(features[:126], dtype=np.float32)


class RecognitionAdapter:

    def __init__(self):
        self.models = {}
        self.metadata = {}
        self.load_models()

    def load_models(self):
        self.models.clear()
        self.metadata.clear()

        for language, path in MODEL_PATHS.items():
            if not path.exists():
                print(f"[Svara] {language}: model not found")
                continue

            try:
                saved = joblib.load(path)

                if not isinstance(saved, dict):
                    raise ValueError(
                        "Expected a model dictionary"
                    )

                model = saved["model"]
                expected_features = (
                    63 if language == "ASL" else 126
                )

                if (
                    model.n_features_in_
                    != expected_features
                ):
                    raise ValueError(
                        "Feature count mismatch"
                    )

                if saved.get(
                    "feature_count"
                ) != expected_features:
                    raise ValueError(
                        "Model metadata mismatch"
                    )

                expected_version = (
                    "svara_asl_63_v1"
                    if language == "ASL"
                    else "svara_isl_126_shared_v1"
                )

                if saved.get(
                    "feature_version"
                ) != expected_version:
                    raise ValueError(
                        "Feature format mismatch"
                    )

                self.models[language] = model
                self.metadata[language] = saved

                print(
                    f"[Svara] {language} loaded:",
                    path.name
                )
                print(
                    f"[Svara] {language} classes:",
                    len(model.classes_)
                )

            except Exception as error:
                print(
                    f"[Svara] {language} load failed:",
                    error
                )

    def get_supported_languages(self):
        languages = [
            ("ASL", "American Sign Language"),
            ("ISL", "Indian Sign Language"),
            ("BSL", "British Sign Language"),
        ]

        result = []

        for code, name in languages:
            model = self.models.get(code)

            result.append({
                "code": code,
                "name": name,
                "is_model_available": model is not None,
                "supported_signs": (
                    list(map(str, model.classes_))
                    if model is not None else []
                ),
                "hands_required": (
                    2 if code == "ISL" else 1
                ),
                "description": (
                    "Recognition available"
                    if model is not None
                    else "Recognition currently unavailable"
                )
            })

        return result

    def predict(self, language, hands_data):
        language = str(language or "ASL").upper()

        if not isinstance(hands_data, list):
            hands_data = []

        count = len(hands_data)

        response = {
            "language": language,
            "status": "unrecognized",
            "prediction": None,
            "confidence": None,
            "hands_detected": count
        }

        if count == 0:
            response["status"] = "no_hand"
            return response

        model = self.models.get(language)

        if model is None:
            response["status"] = "model_unavailable"
            return response

        try:
            if language == "ASL":
                features = normalize_asl(hands_data)
            elif language == "ISL":
                features = normalize_isl(hands_data)
            else:
                response["status"] = "model_unavailable"
                return response

            probabilities = model.predict_proba(
                np.asarray([features], dtype=np.float32)
            )[0]

            best_index = int(np.argmax(probabilities))
            confidence = float(probabilities[best_index])

            response["confidence"] = round(
                confidence, 3
            )
            response["candidate"] = str(
                model.classes_[best_index]
            )

            if confidence >= CONFIDENCE_THRESHOLD:
                response["status"] = "recognized"
                response["prediction"] = str(
                    model.classes_[best_index]
                )

        except (ValueError, TypeError, KeyError, IndexError) as error:
            print("[Svara] Invalid input:", error)

        except Exception as error:
            print("[Svara] Prediction failed:", error)

        return response


adapter = RecognitionAdapter()
