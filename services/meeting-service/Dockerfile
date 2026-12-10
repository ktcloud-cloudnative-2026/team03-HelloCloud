FROM python:3.13.18-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS dependencies
WORKDIR /app
ENV PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.lock .
RUN pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r requirements.lock && pip check

FROM dependencies AS test
COPY application.py test_application.py ./
RUN python -m unittest -v

FROM dependencies AS runtime
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
 && rm -rf /var/lib/apt/lists/* \
 && python -m pip uninstall --yes pip
COPY application.py ./
USER 10001:10001
EXPOSE 8087
CMD ["uvicorn", "application:app", "--host", "0.0.0.0", "--port", "8087"]
