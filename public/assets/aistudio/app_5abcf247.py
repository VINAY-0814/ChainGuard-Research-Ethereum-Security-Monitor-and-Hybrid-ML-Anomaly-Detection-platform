import json, pandas as pd, streamlit as st
from database import db
from processing.preprocessing import valid_address
from collectors.etherscan_collector import collect

st.set_page_config(page_title="Ethereum Security Monitor", page_icon="🛡️", layout="wide")

def q(sql, args=()):
    c = db.connect()
    try:
        return pd.read_sql_query(sql, c, params=args)
    finally:
        c.close()

FEED = """SELECT t.hash,t.sender,t.receiver,t.value_eth,t.gas_limit,t.gas_price_gwei,t.gas_used,t.status,
 p.score AS risk_score, COALESCE(p.category,'Not scored') AS risk FROM transactions t LEFT JOIN predictions p USING(hash)"""

def overview():
    s = q("SELECT status, COUNT(*) n FROM transactions GROUP BY status").set_index("status").n
    r = q("SELECT category, COUNT(*) n FROM predictions GROUP BY category").set_index("category").n
    pending = int(s.get("pending", 0))
    vals = [("Total", int(s.sum())), ("Pending", pending), ("Confirmed", int(s.sum()) - pending)]
    vals += [(k, int(r.get(k, 0))) for k in ("Low", "Medium", "High", "Insufficient Data")]
    for col, (k, v) in zip(st.columns(len(vals)), vals):
        col.metric(k, v)

@st.fragment(run_every=5)
def live():
    st.caption("Run the collector separately. Refreshes every 5 s.")
    st.dataframe(q(FEED + " ORDER BY t.first_seen DESC LIMIT 100"), hide_index=True)

def analytics():
    m = q("SELECT model,metrics FROM model_performance ORDER BY created DESC")
    if m.empty:
        st.info("No trained model yet. Train with a verified labelled dataset.")
    for _, row in m.drop_duplicates("model").iterrows():
        d = json.loads(row.metrics); cm = d.pop("confusion_matrix")
        st.subheader(row.model); st.dataframe(pd.DataFrame([d]), hide_index=True)
        st.table(pd.DataFrame(cm, ["actual 0", "actual 1"], ["predicted 0", "predicted 1"]))
    r = q("SELECT category, COUNT(*) n FROM predictions GROUP BY category")
    if not r.empty:
        st.subheader("Risk distribution"); st.bar_chart(r, x="category", y="n")
    t = q("SELECT datetime(first_seen,'unixepoch','start of day') day, COUNT(*) n FROM transactions GROUP BY day")
    if not t.empty:
        st.subheader("Transactions per day"); st.line_chart(t, x="day", y="n")

def wallet():
    a = st.text_input("Wallet address").strip().lower()
    if not a:
        return
    if not valid_address(a):
        st.error("Enter a 0x address with 40 hex characters."); return
    if st.button("Fetch history from Etherscan"):
        try:
            c = db.connect(); st.success(f"{collect(c, a)} new transactions")
        except Exception as e:
            st.error(str(e) if isinstance(e, (RuntimeError, ValueError)) else "Fetch failed")
    d = q(FEED + " WHERE t.sender=? OR t.receiver=? ORDER BY t.first_seen DESC", (a, a))
    if d.empty:
        st.info("No stored transactions."); return
    x, y, z = st.columns(3)
    x.metric("Transactions", len(d)); y.metric("Sent (ETH)", round(d[d.sender == a].value_eth.sum(), 4))
    z.metric("Unique counterparties", len(set(d.sender) | set(d.receiver.dropna())) - 1)
    days = q("SELECT date(first_seen,'unixepoch') day, COUNT(*) n FROM transactions WHERE sender=? OR receiver=? GROUP BY day", (a, a))
    st.bar_chart(days, x="day", y="n"); st.dataframe(d, hide_index=True)

def alerts():
    d = q("SELECT datetime(a.created,'unixepoch') time_utc,a.hash,a.score,t.sender,t.receiver,t.value_eth FROM alerts a LEFT JOIN transactions t USING(hash) ORDER BY a.created DESC")
    st.warning(f"{len(d)} high-risk alerts. Model flags, not confirmed fraud.")
    st.dataframe(d, hide_index=True)

PAGES = {"Overview": overview, "Live Monitoring": live, "AI Analytics": analytics, "Wallet Analysis": wallet, "Alerts": alerts}
page = st.sidebar.radio("Page", list(PAGES))
st.title(page)
PAGES[page]()
