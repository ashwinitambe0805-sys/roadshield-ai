# RoadShield AI — Intelligent Road Safety Monitoring System

RoadShield AI is a full-stack road safety monitoring application that analyzes real camera frames (webcam, uploaded video/image, CCTV snapshot URL, or included sample traffic scenes) to detect pedestrians, two-wheelers, and vehicles, track objects across frames, estimate probabilistic collision risks (with TTC when tracking history permits), flag helmet non-compliance and wrong-side driving for human review, detect visible road hazards (potholes, obstructions, waterlogging), and generate deduplicated visual/audio alerts backed by SQLite.

## Architecture & Runtime Transparency

This application runs completely inside a unified **Node.js + Express + React/Vite + SQLite** stack on port `3000`:

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, Chart.js (`react-chartjs-2`), Lucide icons, HTML5 Canvas bounding-box/trail overlay, Web Audio API warning synthesizer.
- **Backend (`server.ts`, `server/`)**: Express REST API with role-based access control (`admin`, `operator`, `viewer`), scrypt password hashing, SHA-256 hashed Bearer sessions held strictly in browser memory, validated file uploads (`multer`), and formula-safe CSV export.
- **AI & Computer Vision (`server/ai/`)**:
  - `detection.ts`: Real multimodal vision inference via server-side `@google/genai` (`gemini-helium` using `ai.interactions.create` with structured JSON bounding boxes). No fake detections or hardcoded dashboard counts are ever used.
  - `tracking.ts`: ByteTrack-inspired two-stage multi-object tracker (`MultiObjectTracker`) preserving track IDs (`TRK-001`, ...), motion trails, headings, and calibrated speed (km/h **only** when camera `metersPerPixel` calibration is configured).
  - `collision.ts`: Mathematical proximity, relative closing speed, and Time-to-Collision (TTC) estimator outputting `LOW`, `MEDIUM`, or `HIGH` risk with probabilistic phrasing (never claiming certainty).
  - `alerts.ts`: Cooldown-based alert deduplication preventing repeated noise for the same continuous track pair or hazard.
- **Database (`server/database/`)**: SQLite (`better-sqlite3`) containing all 10 required domain tables (`Users`, `Cameras`, `DetectionEvents`, `PedestrianEvents`, `VehicleEvents`, `CollisionRisks`, `TrafficViolations`, `RoadHazards`, `Alerts`, `SchoolZones`) plus `Sessions` and `SystemSettings`.

> **Note on Python / FastAPI / YOLOv8 / OpenCV**: This hosted sandbox executes Node.js/TypeScript rather than a GPU-backed Python/FastAPI/YOLOv8/OpenCV worker. All core modules requested (object detection, tracking, collision TTC estimation, helmet detection, road hazards, school zones, alerts, SQLite persistence, authentication, and tests) are implemented live in this full-stack runtime. If you wish to swap in a local self-hosted YOLOv8 + OpenCV + ByteTrack Python microservice later, point `server/ai/detection.ts` at that HTTP endpoint while keeping the existing tracker, risk estimator, database, and UI intact.

## Installation & Running

```bash
npm install
npm run dev
```

For production build:

```bash
npm run build
npm start
```

### Environment Variables (`.env`)

- `GEMINI_API_KEY` — Required for server-side vision analysis (`Settings > Secrets` in AI Studio).
- `ADMIN_EMAIL` / `ADMIN_PASSCODE` — Optional environment-configured administrator login. If unset, the app presents a secure one-time first-run Administrator Setup screen that locks itself once claimed.
- `DATABASE_PATH` — Optional SQLite path (defaults to `./data/roadshield.db`).
- `DEFAULT_RETENTION_DAYS` — Optional retention window in days (defaults to `30`).

## Running Automated Tests

```bash
npm test
```

The test suite (`tests/roadshield.test.ts`) verifies:
- Salted `scrypt` password hashing & verification
- Upload MIME/extension validation, path traversal confinement, CSV formula escaping, and SSRF snapshot URL filtering
- IoU calculation, persistent multi-frame track ID association, and calibration-gated speed estimation
- Probabilistic collision-risk & TTC computation
- Cooldown-based alert deduplication
- SQLite schema creation (all 10 domain tables), session lookup, dashboard aggregates, incident filtering, and data retention purge

## Demo Instructions

1. Launch the app and complete the initial Administrator Setup form (password ≥ 8 chars).
2. Open **Live monitor** from the left sidebar.
3. Choose one of the four included sample traffic CCTV scenes (**Oak Elementary Crosswalk**, **Central Junction Riders**, **Station Road East**, or **North Arterial Corridor**) — or switch to **Webcam**, **Upload video/image**, or **Snapshot URL**.
4. Click **Analyze frame** (or **Start monitoring** for webcam/video streams).
5. Inspect bounding boxes, track IDs, crossing zone overlays, collision risk vectors, road hazards, helmet compliance flags, and emitted visual/audio alerts.
6. Return to **Dashboard** to see real SQLite-backed KPIs and Chart.js visualizations, **Incidents** to search/filter/review/export CSV, **School zones** to tune crosswalk density thresholds, and **Hazards & violations** to run human review before any enforcement decision.
