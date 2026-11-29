# DriveX transform — validate → clean / alert / DLQ Kafka pipeline.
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
    --index-url https://pypi.tuna.tsinghua.edu.cn/simple \
    --extra-index-url https://mirrors.aliyun.com/pypi/simple/ \
    --extra-index-url https://pypi.org/simple \
    -r requirements.txt

COPY --chown=drivex:drivex main.py ./

USER drivex

# Reads KAFKA_* from the environment only; main.py never loads .env.
CMD ["python", "-u", "main.py"]
