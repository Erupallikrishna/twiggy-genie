# ── Stage 1: build the React frontend ────────────────────────────────────────
FROM node:20-slim AS frontend-builder
WORKDIR /app/frontend

# Install dependencies (layer-cached as long as lockfile doesn't change)
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# Copy source and build
COPY frontend/ ./
RUN npm run build

# ── Stage 2: Python API + compiled frontend ───────────────────────────────────
FROM python:3.12-slim
WORKDIR /app

# Install Python dependencies
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# Apply pydantic/mcp compatibility shim at image build time
# mcp 1.12.4 imports eval_type_backport which was removed in pydantic 2.10+
RUN python -c "\
import pathlib, site; \
for sp in site.getsitepackages(): \
    f = pathlib.Path(sp) / 'pydantic/_internal/_typing_extra.py'; \
    if f.exists() and 'eval_type_backport' not in f.read_text(): \
        f.write_text(f.read_text() + '\ndef eval_type_backport(value,globalns=None,localns=None,type_params=None):\n    return value\n'); \
        print(f'Patched {f}'); break \
"

# Copy dataset, backend code, and compiled frontend
COPY twiggy_genie_v1 ./twiggy_genie_v1
COPY backend ./backend
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
