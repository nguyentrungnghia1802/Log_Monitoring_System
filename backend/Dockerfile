# syntax=docker/dockerfile:1.7

FROM gradle:8.8-jdk21 AS build

WORKDIR /workspace

# The Gradle build includes the sibling SDK and example modules, so the build
# context is the repository root rather than only the backend directory.
COPY backend/gradlew backend/gradlew.bat backend/settings.gradle backend/build.gradle ./backend/
COPY backend/gradle ./backend/gradle
COPY backend/src ./backend/src
COPY sdk ./sdk
COPY examples ./examples

WORKDIR /workspace/backend
RUN sed -i 's/\r$//' ./gradlew \
    && chmod +x ./gradlew \
    && ./gradlew bootJar --no-daemon --no-parallel \
    && cp build/libs/log-monitoring-system-*-SNAPSHOT.jar /tmp/app.jar

FROM eclipse-temurin:21-jre-jammy AS runtime

RUN apt-get update \
    && apt-get install --no-install-recommends -y ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid 10001 --no-create-home \
       --home-dir /nonexistent --shell /usr/sbin/nologin app

WORKDIR /app
COPY --from=build /tmp/app.jar /app/app.jar
RUN chown 10001:10001 /app/app.jar

ENV SERVER_PORT=8080
ENV JAVA_TOOL_OPTIONS="-XX:InitialRAMPercentage=25.0 -XX:MaxRAMPercentage=75.0 -XX:+ExitOnOutOfMemoryError"

EXPOSE 8080
USER 10001:10001

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD curl --fail --silent http://127.0.0.1:8080/actuator/health/liveness || exit 1

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
