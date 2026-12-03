"""
Modelo final (FINAL_VERSION de versions.py): los hiperparámetros de FINAL_BASE reentrenados con todos
los ordeños, como acordó el reporte de selección del modelo ("el modelo elegido se reentrena con todos
los datos, incluidos los más recientes").

Con todos los ordeños ya no queda un periodo sin usar para calibrar y fijar el umbral, así que por
evento se entrenan dos modelos con los mismos hiperparámetros:

1. Uno con el 85 % más antiguo (train + val), solo para calibrar: su Platt y su umbral (el mayor que
   detecta al menos 80 % de los eventos) se ajustan en el 15 % más reciente, que no vio. Es recalibrar
   con las semanas más recientes, como indica el plan de mantenimiento de Deployment.
2. El modelo final, con el 100 % de los ordeños, al que se le aplican ese Platt y ese umbral.

El paso 2 supone que los dos modelos dan log-odds parecidos en los ordeños que ambos vieron; se mide
en "transferencia" (correlación, diferencia de medias y razón de desviaciones). Las métricas de test
del modelo de referencia (FINAL_BASE) se copian en "test" como referencia: el modelo final no tiene
un test independiente.

Uso, desde la raíz del repo:
    python src/MODELING/XGBoost/final.py
"""

import json
from functools import partial
from pathlib import Path

import numpy as np

from dataset import EVENTS, build_features, load_sessions, split_by_time
from evaluation import choose_threshold, evaluate
from versions import BASE_DIR, FINAL_BASE, FINAL_DIR, FINAL_VERSION, VERSIONS
from xgboost_model import calibrate, train_event

ROOT = Path(__file__).resolve().parents[3]
INPUT_PATH = ROOT / "Data" / "dataset_vacas_integrado.csv"
REFERENCE_METRICS = BASE_DIR / "models" / FINAL_BASE / "metrics.json"

TRAIN_FRACTION = 0.70  # Mismos cortes que main.py: el 15 % más reciente calibra y fija el umbral.
VAL_FRACTION = 0.15
TARGET_RECALL = 0.80  # Criterio de negocio: detectar al menos 80 % de las anomalías.
RANDOM_STATE = 42


def transfer(fit_model, final_model, X, rows):
    """Qué tan parecidos son los log-odds de los dos modelos en ordeños que ambos vieron."""
    a = fit_model.predict(X.iloc[rows], output_margin=True)
    b = final_model.predict(X.iloc[rows], output_margin=True)
    return {"correlacion": float(np.corrcoef(a, b)[0, 1]), "diferencia_media": float(b.mean() - a.mean()),
            "razon_desviacion": float(b.std() / a.std())}


def main():
    sessions = load_sessions(INPUT_PATH)
    X, labels = build_features(sessions)
    idx = split_by_time(sessions["inicio"], TRAIN_FRACTION, VAL_FRACTION)
    fit_rows = np.concatenate([idx["train"], idx["val"]])
    recent_rows = idx["test"]
    all_rows = np.arange(len(X))
    with open(REFERENCE_METRICS, encoding="utf-8") as file:
        reference = json.load(file)

    params = VERSIONS[FINAL_BASE]
    fit = partial(train_event, params=params, random_state=RANDOM_STATE)
    start = sessions["inicio"]
    results = {
        "version": FINAL_VERSION, "base": FINAL_BASE, "params": params,
        "entrenamiento": {"ordenos": int(len(all_rows)), "desde": f"{start.min():%d/%m/%Y}",
                          "hasta": f"{start.max():%d/%m/%Y}"},
        "calibracion_en": {"ordenos": int(len(recent_rows)), "desde": f"{start.iloc[recent_rows].min():%d/%m/%Y}",
                           "hasta": f"{start.iloc[recent_rows].max():%d/%m/%Y}"},
    }
    FINAL_DIR.mkdir(parents=True, exist_ok=True)
    print(f"[version] {FINAL_VERSION} = {FINAL_BASE} {params} with all milkings")

    for event in EVENTS:
        y = labels[event]
        print(f"\n[training] {event}: 85 % model to calibrate, then the final model with all milkings")
        fit_model = fit(X, y, fit_rows)
        calibrated = calibrate(fit_model, X, y, recent_rows)
        threshold = choose_threshold(calibrated, X, y, recent_rows, TARGET_RECALL)
        recent = evaluate(calibrated, X, y, {"reciente": recent_rows}, threshold)["reciente"]

        final_model = fit(X, y, all_rows)
        final_model.save_model(FINAL_DIR / f"{event}.json")
        moved = transfer(fit_model, final_model, X, fit_rows)
        results[event] = {
            # El nombre se conserva por la interfaz; aquí el umbral se eligió en el 15 % más reciente.
            "threshold_recall_val": threshold,
            "platt": {"slope": calibrated.slope, "intercept": calibrated.intercept},
            "calibracion": recent, "transferencia": moved,
            "test": reference[event]["test"], "test_de": FINAL_BASE,
        }
        t = recent["threshold_recall"]
        print(f"  threshold {threshold:.3f} | recent 15 %: recall {t['recall']:.1%}, precision {t['precision']:.1%}, "
              f"F1 {t['f1']:.3f}, Brier {recent['brier']:.3f}")
        print(f"  transfer on train+val: r {moved['correlacion']:.3f}, mean diff {moved['diferencia_media']:+.3f}, "
              f"sd ratio {moved['razon_desviacion']:.3f}")

    with open(FINAL_DIR / "metrics.json", "w", encoding="utf-8") as file:
        json.dump(results, file, indent=2)
    print(f"\nFinal models and metrics in {FINAL_DIR.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
