# AI-Driven Inventory Management System (DreamsAI Inventory Twin)

> **Project Status:** ✅ **Completed & Submitted** (Final Report & Presentation submitted — December 2026, CSE299.14 Group 5, North South University).  
> Maintained as an open academic reference and reproducible starter repository for future students.

An end-to-end **AI-driven demand forecasting, digital twin inventory simulation, and full-stack supply chain web platform** built on the Walmart M5 dataset (~5.3 years of daily retail data) and extensible to custom multi-CSV retail datasets.

This project integrates domain-aware feature engineering (meteorological seasons, cyclical harmonics, pre-holiday stocking countdowns), conducts a multi-paradigm benchmark between specialized gradient boosting and foundation models, applies Principal Component Analysis (PCA) for multicollinearity pruning, simulates realistic shelf inventory dynamics, and packages the pipeline into a **Django + React** web application (**DreamsAI Inventory Twin**).

---

## 🚀 Key Highlights & Research Contributions

1. **Domain Feature Engineering (17 Features):**
   - **Occasion & Holiday Proximity:** Pre-holiday stocking countdowns (`days_to_event = (next_event - t).clip(0, 15)`) and post-holiday hangover vectors (`days_since_event`) capture non-linear stocking rushes that standard binary `0/1` flags miss.
   - **Continuous Circular Harmonics:** $\sin(2\pi \cdot \text{day\_of\_year} / 365.25)$ and $\cos(\dots)$ project annual calendar dates onto a continuous unit circle, geometrically bridging December 31 to January 1 for decision trees.
   - **Autoregressive Lags & Shifted Rolling Stats:** Lags (1, 7, 14, 28) and rolling statistics (7-day, 28-day) shifted by 1 day to strictly prevent future target leakage.

2. **Multi-Paradigm Forecasting Benchmark:**
   - **Seasonal-Naive (Lag 7):** Classical baseline repeating weekly consumption patterns.
   - **Fine-Tuned LightGBM (Tweedie Loss, $p=1.1$):** Optimized for zero-inflated, intermittent retail sales distributions.
   - **Zero-Shot Gemini LLM (Google GenAI API):** Evaluates whether text foundation models can leverage pre-trained world knowledge of cultural holidays and calendar rhythms through structured in-context prompts.
   - **Zero-Shot Nixtla TimeGPT API:** Assesses dedicated, pre-trained numerical time series foundation models (TSFMs) trained on 100B+ data points for zero-shot retail forecasting.

3. **PCA Multicollinearity Diagnosis & Dimensionality Pruning:**
   - Diagnosed severe correlation clusters ($PC_1$ volume, $PC_2$ annual seasonality, $PC_3$ holiday countdowns).
   - Pruned redundant features ($17 \to 12 \to 10 \to 8$) while preserving accuracy parity (MAE 0.8264 with 10 features vs. 0.8297 full baseline) and accelerating training.

4. **Digital Twin Synthetic Inventory Engine (Section 18):**
   - Bridges M5's data limitation (unobserved shelf inventory, unrecorded stockouts, and lead times).
   - Explicitly simulates daily physical on-hand inventory ($I_t$), supplier replenishment transit windows ($L \in [3, 5]$ days), restock delivery arrivals, and unfulfilled customer demand (censored demand) during stockout events.

5. **Decision Policies Benchmark (Section 19):**
   - Benchmarks three inventory replenishment policies (**EOQ / Reorder Rule**, **Safety-Stock Policy**, and **ML / AI Policy**) under identical conditions across 6 primary metrics: Total Cost ($), Stockouts (Units & Days), Average Inventory, Service Level (Fill Rate %), Net Profit ($), and Run-to-Run Variance across 5 repeated disruption seeds.

6. **Full-Stack Web Platform (`backend/` + `frontend/`):**
   - **DreamsAI Inventory Twin:** Upload custom retail CSVs (or use `sample_datasets/`), run live LightGBM + Digital Twin + Policy Benchmark jobs with real-time WebSocket progress, view Gemini-powered executive narratives, and export boardroom PDF reports.

---

## 📊 Benchmark Scorecard

Evaluated over a 28-day holdout test horizon ($d_{1627}$ to $d_{1654}$) across 15 representative SKUs spanning FOODS, HOUSEHOLD, and HOBBIES:

| Model | Paradigm | MAE ($\mathcal{L}_1$) | RMSE ($\mathcal{L}_2$) | Avg Rank | Inference Latency | Standing / Role |
|---|---|---|---|---|---|---|
| **Seasonal-Naive (Lag 7)** | Classical Heuristic | ~1.18 (4th) | ~2.18 (4th) | 4.0 | < 0.01 ms | 4th Place (Simple baseline) |
| **Gemini LLM (Zero-Shot)** | Foundation Pretrained LLM | **~1.10 - 1.15 (1st)** | ~2.05 (3rd) | **2.0** | ~1.5 s / SKU | **Co-Winner 🤝 (MAE Leader)** |
| **Nixtla TimeGPT (Zero-Shot)** | Dedicated Time Series FM API | ~0.95 - 1.12 (2nd) | ~1.85 - 2.00 (2nd) | **2.0** | ~0.6 s / SKU | **Strong TSFM Baseline** |
| **Fine-Tuned LightGBM (Tweedie)** | Specialized Tabular GBDT | ~0.62 - 1.15 (3rd) | **~1.18 (1st)** | **2.0** | **~0.05 ms / SKU** | **Co-Winner 🤝 (RMSE Leader)** |

> **Key Finding:** Gemini excels at conditional median estimation (minimizing linear $\mathcal{L}_1$ error), while LightGBM with Tweedie loss accurately anticipates volatile demand spikes and weekend surges (minimizing quadratic $\mathcal{L}_2$ outlier penalties). In production, a **Tiered Hybrid Architecture** is optimal: LightGBM for 99% high-speed batch scoring, and Gemini for cold-start launches and qualitative disruption sensing.

---

## 📁 Repository Structure

```text
Ai_Driven_Inventory_Management/
├── README.md                                 # Repository overview & student quickstart
├── PROJECT_CONTEXT.md                        # Full technical context, architecture & handoff notes
├── Ai_Driven_Inventory_Management.ipynb      # Main research notebook (Sections 1–19)
├── Report/                                   # Final submitted academic report (.pdf & .docx)
├── slides/                                   # Final defense presentation (.pptx)
├── backend/                                  # Django 5 + DRF + Channels/Daphne ASGI backend
│   ├── config/                               # Django settings, ASGI/WSGI, URL routing
│   ├── forecasting/                          # Models, REST/ERP/SaaS/Auth views, WS consumers
│   ├── ml_engine/                            # Feature engine, LightGBM, Digital Twin, Policy Bench,
│   │                                         # Gemini Analyst, PDF export, & 6-stage CSV ingestion
│   ├── manage.py
│   └── requirements.txt
├── frontend/                                 # React 19 + Vite 6 + Tailwind CSS v4 + Recharts UI
│   ├── src/
│   └── package.json
├── sample_datasets/                          # 6 relational retail CSVs ready for testing the web app
├── docker-compose.yml                        # Optional local PostgreSQL 16 + Redis 7 services
├── render.yaml / build.sh                    # Production deployment configuration (Render ASGI)
├── pca_correlation_plots.png                 # PCA Scree, Loadings, Biplot & Correlation Matrix
└── output*.png                               # Forecast trajectories & digital twin diagnostic plots
```

---

## 🛠️ Quickstart for Future Students

Clone the repository first:
```bash
git clone https://github.com/Mahfuz-Ahmed-R/Ai_Driven_Inventory_Management.git
cd Ai_Driven_Inventory_Management
```

### Environment Variables (`.env`)
Create a `.env` file in the project root (never commit `.env` to Git):
```env
# Required for Gemini LLM forecasting / executive narrative (optional if using LightGBM only)
GEMINI_API_KEY=your_gemini_api_key_here

# Optional: Nixtla TimeGPT API (used in Notebook Section 13)
NIXTLA_API_KEY=your_nixtla_api_key_here

# Optional: SMTP credentials for email OTP in the web app
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_HOST_USER=your_email@example.com
EMAIL_HOST_PASSWORD=your_app_password
EMAIL_USE_TLS=True
DEFAULT_FROM_EMAIL=your_email@example.com
```

---

### Option A: Run the Research Notebook (Jupyter / Google Colab)
1. **Dataset Note:** `m5-forecasting-accuracy.zip` is excluded from Git (`.gitignore`) due to file size. Download it from the [Kaggle M5 Forecasting Accuracy Competition](https://www.kaggle.com/c/m5-forecasting-accuracy/data) and place `m5-forecasting-accuracy.zip` in the project root (or Google Drive when using Colab).
2. **Install Python Dependencies:**
   ```bash
   pip install pandas numpy scikit-learn lightgbm matplotlib seaborn google-genai nixtla python-dotenv holidays
   ```
3. **Run:** Open `Ai_Driven_Inventory_Management.ipynb` in Jupyter or Google Colab and execute Sections 1–19 sequentially.

---

### Option B: Run the Full-Stack Web Platform (DreamsAI Inventory Twin)

The web platform works **out-of-the-box with zero external database setup** (defaults to local SQLite + in-memory WebSocket channel layer).

#### 1. Start the Backend (Django + ASGI)
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```
*(For full WebSocket streaming via Daphne ASGI, run `daphne -b 0.0.0.0 -p 8000 config.asgi:application` instead of `runserver`.)*

#### 2. Start the Frontend (React + Vite)
Open a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Visit **`http://localhost:5173`** in your browser. Vite automatically proxies `/api` and `/ws` requests to `http://127.0.0.1:8000`.

#### 3. Try Sample Datasets
You can test the full ingestion, forecasting, digital twin, and policy benchmark pipeline immediately by uploading the CSV files in `sample_datasets/`:
- `1_product_catalog.csv`
- `2_supplier_information.csv`
- `3_purchase_order_history.csv`
- `4_inventory_history.csv`
- `5_sales_history.csv`
- `6_marketing_data.csv`

*(Optional: If you want PostgreSQL + Redis locally, run `docker-compose up -d` from the root and set `DB_ENGINE=postgres` and `REDIS_URL=redis://localhost:6379/0` in `.env`.)*

---

## 📄 Academic Deliverables Included
- **Final Report:** `Report/Group_05_AIDriven Inventory Management.pdf` and `Report/Group_05_AI_Driven_Inventory_Management.docx`
- **Presentation Slides:** `slides/CSE299.14 _ Group 5 _ Project.pptx`
- **Technical Context:** `PROJECT_CONTEXT.md` (detailed methodology, known limitations, and architectural notes)

---

## 🎓 Academic Attribution

- **Institution:** North South University
- **Course / Group:** CSE299.14 — Group 5
- **Domain:** AI-Driven Supply Chain Management & Retail Predictive Analytics
- **Dataset:** M5 Forecasting Competition (Walmart retail sales, Kaggle)
