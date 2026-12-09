FROM python:3.13.18-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS dependencies
WORKDIR /app
ENV PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.lock .
RUN pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r requirements.lock \
    && pip check

FROM dependencies AS model
ENV HF_HUB_DISABLE_XET=1
RUN python - <<'PY'
from huggingface_hub import snapshot_download

snapshot_download(
    repo_id="Systran/faster-whisper-small",
    revision="536b0662742c02347bc0e980a01041f333bce120",
    local_dir="/opt/whisper-small",
    token=False,
    allow_patterns=["README.md", "config.json", "model.bin", "tokenizer.json", "vocabulary.txt"],
)
PY

FROM dependencies AS test
COPY integration-requirements.lock ./
RUN pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r integration-requirements.lock \
    && pip check
COPY consumer.py whisper_worker.py test_consumer.py test_whisper_worker.py ./
RUN python -m unittest -v

FROM dependencies AS runtime
ENV HF_HUB_OFFLINE=1
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
 && rm -rf /var/lib/apt/lists/*
COPY --from=model /opt/whisper-small/ /opt/whisper-small/
COPY whisper_worker.py .
USER 10001:10001
ENTRYPOINT ["python", "/app/whisper_worker.py"]


FROM runtime AS consumer
USER root
COPY integration-requirements.lock .
RUN pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r integration-requirements.lock \
    && pip check \
    && python -m pip uninstall --yes pip
COPY consumer.py .
USER 10001:10001
ENTRYPOINT ["python", "/app/consumer.py"]

FROM runtime AS cli
USER root
RUN python -m pip uninstall --yes pip
USER 10001:10001

FROM consumer AS worker
