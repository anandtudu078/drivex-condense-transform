FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
	ca-certificates \
	&& rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --timeout 30 --retries 3 \
 	--index-url https://pypi.tuna.tsinghua.edu.cn/simple \
 	--extra-index-url https://mirrors.aliyun.com/pypi/simple/ \
	--extra-index-url https://pypi.org/simple \
	-r requirements.txt

COPY main.py .

CMD ["python", "-u", "main.py"]
