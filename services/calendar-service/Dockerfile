# 빌드 컨텍스트는 services/ 입니다: docker build -f calendar-service/Dockerfile .
FROM eclipse-temurin:17.0.21_9-jdk-noble AS build
WORKDIR /workspace
COPY . .
RUN ./gradlew :calendar-service:bootJar --no-daemon

# CI가 docker build --target test로 실행한다.
FROM build AS test
RUN ./gradlew :common:check :calendar-service:check --no-daemon

FROM eclipse-temurin:17.0.21_9-jre-noble
RUN apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade libc-bin libc6 locales \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /workspace/calendar-service/build/libs/calendar-service.jar app.jar
USER 10001
EXPOSE 8084
ENTRYPOINT ["java", "-jar", "app.jar"]
