import streamlit as st
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import accuracy_score, precision_score, recall_score, f1_score, confusion_matrix, ConfusionMatrixDisplay, classification_report
from xgboost import XGBClassifier
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import LSTM, Dense, Dropout
from tensorflow.keras.callbacks import EarlyStopping

st.set_page_config(page_title="Blockchain AI Security Monitor", page_icon="🛡️", layout="wide")
st.title("🛡️ Blockchain Network Traffic – AI Anomaly Detection")
st.caption("Hybrid XGBoost + LSTM demonstration based on the supplied journal.")

FEATURES = ["packet_size", "transaction_rate", "latency_ms", "failed_logins", "gas_used", "connection_count"]
LABELS = {0: "Secure", 1: "Moderate Risk", 2: "High Risk"}
COLORS = {0: "#2e8b57", 1: "#e0a020", 2: "#c43b3b"}

@st.cache_data
def make_demo_data(n=3000, seed=42):
    rng = np.random.default_rng(seed)
    y = rng.choice([0, 1, 2], size=n, p=[0.65, 0.23, 0.12])
    x = np.zeros((n, len(FEATURES)), dtype=float)
    for cls in [0, 1, 2]:
        ix = np.where(y == cls)[0]
        if cls == 0:
            means = [450, 12, 35, 0.2, 21000, 4]
        elif cls == 1:
            means = [850, 30, 95, 2.0, 48000, 11]
        else:
            means = [1500, 65, 220, 7.0, 85000, 25]
        scales = [160, 5, 14, 0.8, 8000, 2] if cls == 0 else ([260, 10, 35, 1.5, 15000, 4] if cls == 1 else [400, 18, 65, 2.5, 22000, 7])
        x[ix] = rng.normal(means, scales, size=(len(ix), len(FEATURES)))
    x = np.maximum(x, 0)
    df = pd.DataFrame(x, columns=FEATURES)
    df["label"] = y
    return df

def prepare_data(df):
    if "label" not in df.columns:
        raise ValueError("CSV must contain a 'label' column with values 0, 1, or 2.")
    missing = [c for c in FEATURES if c not in df.columns]
    if missing:
        raise ValueError("CSV is missing required feature columns: " + ", ".join(missing))
    clean = df[FEATURES + ["label"]].copy()
    for c in FEATURES + ["label"]:
        clean[c] = pd.to_numeric(clean[c], errors="coerce")
    clean = clean.replace([np.inf, -np.inf], np.nan).dropna()
    clean = clean[clean["label"].isin([0, 1, 2])]
    if len(clean) < 60:
        raise ValueError("Please provide at least 60 valid rows after cleaning.")
    return clean

@st.cache_resource
def train_models(data_hash, X_train_scaled, y_train, X_test_scaled, y_test):
    # XGBoost classifier
    xgb = XGBClassifier(
        n_estimators=120, max_depth=4, learning_rate=0.08,
        subsample=0.9, colsample_bytree=0.9, objective="multi:softprob",
        num_class=3, eval_metric="mlogloss", random_state=42,
        n_jobs=4
    )
    xgb.fit(X_train_scaled, y_train)

    # LSTM expects sequences: here each traffic record is a one-step sequence.
    # For genuine temporal modelling, arrange consecutive time-ordered records.
    Xtr = X_train_scaled.reshape((X_train_scaled.shape[0], 1, X_train_scaled.shape[1]))
    Xte = X_test_scaled.reshape((X_test_scaled.shape[0], 1, X_test_scaled.shape[1]))
    lstm = Sequential([
        LSTM(32, input_shape=(1, X_train_scaled.shape[1])),
        Dropout(0.2),
        Dense(16, activation="relu"),
        Dense(3, activation="softmax")
    ])
    lstm.compile(optimizer="adam", loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    stop = EarlyStopping(monitor="val_loss", patience=3, restore_best_weights=True)
    lstm.fit(Xtr, y_train, validation_split=0.15, epochs=12, batch_size=32,
             callbacks=[stop], verbose=0)
    return xgb, lstm

with st.sidebar:
    st.header("Data source")
    uploaded = st.file_uploader("Upload labelled CSV (optional)", type=["csv"])
    st.markdown("**Required columns**")
    st.code(", ".join(FEATURES + ["label"]), language="text")
    st.markdown("**Labels:** `0` Secure · `1` Moderate · `2` High")
    st.info("No CSV? The app uses generated demonstration traffic. This is not real blockchain telemetry.")

if uploaded:
    try:
        raw_df = pd.read_csv(uploaded)
        data = prepare_data(raw_df)
        data_source = "Uploaded CSV"
    except Exception as e:
        st.error(str(e))
        st.stop()
else:
    data = make_demo_data()
    data_source = "Generated demonstration data"

st.write(f"**Data source:** {data_source} · **Valid records:** {len(data):,}")
X = data[FEATURES].to_numpy(dtype=np.float32)
y = data["label"].to_numpy(dtype=np.int64)
X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.25, random_state=42, stratify=y
)
scaler = StandardScaler()
X_train_s = scaler.fit_transform(X_train).astype(np.float32)
X_test_s = scaler.transform(X_test).astype(np.float32)

with st.spinner("Training XGBoost and LSTM models… (first run may take a minute)"):
    cache_key = str(int(data[FEATURES + ["label"]].to_numpy().sum() * 1000)) + str(len(data))
    xgb, lstm = train_models(cache_key, X_train_s, y_train, X_test_s, y_test)

xgb_prob = xgb.predict_proba(X_test_s)
lstm_prob = lstm.predict(X_test_s.reshape((len(X_test_s), 1, len(FEATURES))), verbose=0)
hybrid_prob = (xgb_prob + lstm_prob) / 2.0
pred = np.argmax(hybrid_prob, axis=1)

a, b, c, d = st.columns(4)
a.metric("Hybrid accuracy", f"{accuracy_score(y_test, pred)*100:.1f}%")
b.metric("Precision (macro)", f"{precision_score(y_test, pred, average='macro', zero_division=0)*100:.1f}%")
c.metric("Recall (macro)", f"{recall_score(y_test, pred, average='macro', zero_division=0)*100:.1f}%")
d.metric("F1-score (macro)", f"{f1_score(y_test, pred, average='macro', zero_division=0)*100:.1f}%")

left, right = st.columns(2)
with left:
    st.subheader("Confusion matrix")
    fig, ax = plt.subplots()
    ConfusionMatrixDisplay(confusion_matrix(y_test, pred, labels=[0,1,2]),
                           display_labels=["Secure", "Moderate", "High"]).plot(ax=ax, colorbar=False)
    st.pyplot(fig)
    plt.close(fig)
with right:
    st.subheader("Traffic class distribution")
    counts = data["label"].map(LABELS).value_counts()
    st.bar_chart(counts)

st.subheader("Test predictions")
results = pd.DataFrame(X_test[:20], columns=FEATURES)
results["Actual"] = [LABELS[int(v)] for v in y_test[:20]]
results["Predicted"] = [LABELS[int(v)] for v in pred[:20]]
results["Confidence"] = np.max(hybrid_prob[:20], axis=1).round(3)
st.dataframe(results, use_container_width=True)

st.subheader("Try a traffic record")
with st.form("single_record"):
    cols = st.columns(3)
    values = []
    defaults = [500.0, 12.0, 35.0, 0.0, 21000.0, 4.0]
    for i, feature in enumerate(FEATURES):
        values.append(cols[i % 3].number_input(feature.replace("_", " ").title(), min_value=0.0, value=defaults[i]))
    submitted = st.form_submit_button("Analyse traffic")
if submitted:
    row = scaler.transform(np.array(values, dtype=np.float32).reshape(1, -1))
    p1 = xgb.predict_proba(row)
    p2 = lstm.predict(row.reshape((1, 1, len(FEATURES))), verbose=0)
    p = (p1 + p2) / 2
    cls = int(np.argmax(p))
    st.markdown(f"### Result: **{LABELS[cls]}**")
    st.write(f"Model confidence: **{float(np.max(p))*100:.1f}%**")
    st.progress(float(np.max(p)))

st.caption("Academic prototype only. Synthetic demo data and one-step LSTM input are used by default; do not use this app as a production security system.")
