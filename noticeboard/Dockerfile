FROM python:3.12-slim-bookworm
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils libreoffice-writer libreoffice-calc fonts-dejavu-core fonts-liberation libheif-examples \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY config.yaml ./
COPY server.py attachments.py ./
COPY web ./web
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["python", "server.py"]
