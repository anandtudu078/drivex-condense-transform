# DriveX API — Kafka bridge, risk scoring, dispatch and WebSocket fan-out.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN addgroup --system drivex && adduser --system --ingroup drivex drivex

COPY requirements.txt ./
RUN pip install --no-cache-dir --timeout 30 --retries 3 \
    --index-url https://mirrors.aliyun.com/pypi/simple/ \
    -r requirements.txt

# backend/ is imported as a namespace package: uvicorn backend.main:app.
COPY --chown=drivex:drivex backend ./backend

USER drivex

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
