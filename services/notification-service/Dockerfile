# 빌드 컨텍스트는 services/ 입니다: docker build -f notification-service/Dockerfile .
FROM eclipse-temurin:17.0.21_9-jdk-noble AS build
WORKDIR /workspace
COPY . .
RUN ./gradlew :notification-service:bootJar --no-daemon

# CI가 docker build --target test로 실행한다.
FROM build AS test
RUN ./gradlew :common:check :notification-service:check --no-daemon

FROM eclipse-temurin:17.0.21_9-jre-noble
WORKDIR /app
COPY --from=build /workspace/notification-service/build/libs/notification-service.jar app.jar
USER 10001
EXPOSE 8085
ENTRYPOINT ["java", "-jar", "app.jar"]
