# Blockchain AI Security Detection System

Real-time Ethereum monitoring with ML risk scoring. Scores are model flags, not proof of fraud.

## Architecture
Etherscan (history) and Alchemy (live) -> `processing/` -> SQLite -> `models/` -> `app.py` dashboard.
Features: overview, live feed, analytics, wallet analysis, alerts, RF/XGBoost/BiLSTM comparison.

## Setup
Python 3.10/3.11. `python -m venv .venv`, activate it, `pip install -r requirements.txt`.
Create a free key at etherscan.io (API Keys) and an Ethereum Mainnet app at alchemy.com.
Copy `.env.example` to `.env` and add both keys.

## Run (from the project folder)
    python -m collectors.etherscan_collector 0xWALLET
    python -m models.train data/labels.csv
    python -m collectors.alchemy_websocket
    streamlit run app.py
    python -m pytest

## Labels and thresholds
`labels.csv` columns: `hash,label,label_source` (1 = verified illicit, 0 = verified legitimate).
Record where each label came from. Unlabelled transactions are ignored, never assumed legitimate.
Collect the sender history first. Split is time-ordered 60/20/20; the same wallet can appear in several splits.
High = validation threshold with best F1; Medium = half of it (a heuristic). Override in `.env`.
BiLSTM is evaluated for comparison; live scoring uses Random Forest or XGBoost.

## Troubleshooting
- Insufficient Data: no model, or sender has fewer than MIN_HISTORY stored transactions (common live).
- Rate limits / high usage: lower MAX_PENDING_PER_SEC (pending transactions are sampled).
- Empty dashboard: run a collector first.

---
## Original network-traffic demo (`streamlit run legacy_demo.py`)

A runnable academic prototype based on the supplied journal's **XGBoost + LSTM** hybrid approach.

## 1. Requirements
- Windows 10/11, Linux, or macOS
- Python 3.10 or 3.11 (recommended)
- Internet connection for the first installation
- 8 GB RAM minimum; 16 GB recommended

## 2. Install and run (Windows)
1. Extract this ZIP file.
2. Open the extracted folder.
3. Click the address bar in File Explorer, type `cmd`, and press Enter.
4. Run these commands:

```bash
py -3.11 -m venv .venv
.venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

If `py -3.11` is unavailable, install Python 3.11 first, then use `python -m venv .venv`.

## 3. Run (macOS/Linux)

```bash
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

The browser will open the dashboard, usually at `http://localhost:8501`.

## 4. Dataset
The app runs immediately using generated demonstration data. It does **not** claim this synthetic data is a real blockchain dataset.

To upload a labelled CSV, include these exact columns:

- `packet_size`
- `transaction_rate`
- `latency_ms`
- `failed_logins`
- `gas_used`
- `connection_count`
- `label`

Labels must be:
- `0` = Secure
- `1` = Moderate Risk
- `2` = High Risk

Rows should be time-ordered if you intend to extend the LSTM to genuine multi-step traffic sequences.

## 5. What the program does
1. Cleans numeric data and removes missing/infinite rows.
2. Splits data into training and testing sets.
3. Scales the traffic features.
4. Trains an XGBoost classifier.
5. Trains an LSTM classifier.
6. Averages their class probabilities as a simple hybrid ensemble.
7. Displays accuracy, precision, recall, F1-score, confusion matrix, and example predictions.

## Important academic note
The supplied journal describes an XGBoost-LSTM approach, but does not provide its original source code or a downloadable dataset. This is an independently written runnable prototype, not a reproduction of the authors' exact implementation. The default generated dataset is for software demonstration only. The current LSTM treats each row as a one-step sequence; a proper temporal experiment requires ordered time-window sequences and a suitable labelled dataset.
