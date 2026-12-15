import os
from pathlib import Path
from dotenv import load_dotenv
ROOT = Path(__file__).parent
load_dotenv(ROOT / ".env")
ETHERSCAN_API_KEY = os.getenv("ETHERSCAN_API_KEY", "")
ALCHEMY_API_KEY = os.getenv("ALCHEMY_API_KEY", "")
DB_PATH = os.getenv("DB_PATH", str(ROOT / "data" / "chain.db"))
MODEL_DIR = ROOT / "saved_models"
MIN_HISTORY = int(os.getenv("MIN_HISTORY", 3))
MAX_PENDING_PER_SEC = float(os.getenv("MAX_PENDING_PER_SEC", 2))
# Empty = use thresholds chosen on the validation split during training
MEDIUM = os.getenv("MEDIUM_THRESHOLD")
HIGH = os.getenv("HIGH_THRESHOLD")
