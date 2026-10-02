FROM python:3.13-slim

RUN pip install --no-cache-dir uv

# Lets the unchanged FastAPI app run on AWS Lambda; it is inert elsewhere
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:0.9.1 /lambda-adapter /opt/extensions/lambda-adapter

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --no-dev --no-install-project

COPY README.md ./
COPY src/ src/
COPY data/raw/ data/raw/
COPY models/ models/

RUN uv sync --no-dev

# Lambda only allows writes under /tmp; the processed CSV is rebuilt there at startup
ENV PROCESSED_DIR=/tmp/processed \
    PATH="/app/.venv/bin:$PATH" \
    PORT=8000

EXPOSE 8000

CMD ["sh", "-c", "uvicorn bike_network_analytics.api.main:app --host 0.0.0.0 --port ${PORT}"]