package com.ideaconnection.common.security;

import static org.assertj.core.api.Assertions.*;

import com.ideaconnection.common.error.ApiException;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Queue;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

/** docs/advanced/resilience.md 4절의 동작을 가짜 user-service로 확인한다. */
class OrganizationMembershipClientTest {
  static final String MEMBER = "{\"member\":true,\"role\":\"MEMBER\"}";

  HttpServer server;
  SimpleMeterRegistry meters = new SimpleMeterRegistry();
  AtomicInteger hits = new AtomicInteger();
  Queue<Integer> statuses = new ArrayDeque<>();
  int status = 200;
  String body = MEMBER;
  long delayMillis;
  AtomicInteger otherOrgHits = new AtomicInteger();
  AtomicLong now = new AtomicLong();

  @BeforeEach
  void setup() throws Exception {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.setExecutor(Executors.newCachedThreadPool());
    server.createContext(
        "/internal/users/orgs/1/members/u1",
        exchange -> {
          hits.incrementAndGet();
          try {
            Thread.sleep(delayMillis);
          } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
          }
          Integer next;
          synchronized (statuses) {
            next = statuses.poll();
          }
          byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(next != null ? next : status, bytes.length);
          exchange.getResponseBody().write(bytes);
          exchange.close();
        });
    server.createContext(
        "/internal/users/orgs/2/members/u1",
        exchange -> {
          otherOrgHits.incrementAndGet();
          byte[] bytes = "{\"member\":false}".getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, bytes.length);
          exchange.getResponseBody().write(bytes);
          exchange.close();
        });
    server.start();
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  OrganizationMembershipClient client(Duration openDuration) {
    return new OrganizationMembershipClient(
        "http://127.0.0.1:" + server.getAddress().getPort(),
        new ObjectMapper(),
        meters,
        openDuration,
        now::get);
  }

  OrganizationMembershipClient client() {
    return client(Duration.ofSeconds(10));
  }

  @Test
  void unavailableUserIsAskedOnceMore() {
    statuses.add(503);
    assertThat(client().requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    assertThat(hits).hasValue(2);
  }

  @Test
  void refusedConnectionIsRetriedOnce() throws Exception {
    int closedPort;
    try (var socket = new ServerSocket(0)) {
      closedPort = socket.getLocalPort();
    }
    var client =
        new OrganizationMembershipClient(
            "http://127.0.0.1:" + closedPort,
            new ObjectMapper(),
            meters,
            Duration.ofSeconds(10),
            now::get);
    assertCode(client, "MEMBERSHIP_UNAVAILABLE");
    assertThat(retryCalls("failed_with_retry")).isEqualTo(1);
  }

  @Test
  void slowUserIsNotAskedAgain() {
    delayMillis = 1_500;
    long started = System.nanoTime();
    assertCode(client(), "MEMBERSHIP_UNAVAILABLE");
    assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofMillis(1_400));
    assertThat(hits).hasValue(1);
  }

  @Test
  void breakerOpensAndStopsCallingUser() {
    status = 500;
    var client = client();
    for (int i = 0; i < 20; i++) assertCode(client, "MEMBERSHIP_UNAVAILABLE");
    assertThat(hits).hasValue(20);

    status = 200;
    assertCode(client, "MEMBERSHIP_UNAVAILABLE");
    assertThat(hits).hasValue(20);
    assertThat(
            meters
                .get("resilience4j.circuitbreaker.state")
                .tag("name", OrganizationMembershipClient.NAME)
                .tag("state", "open")
                .gauge()
                .value())
        .isEqualTo(1);
  }

  @Test
  void breakerClosesAfterUserRecovers() throws Exception {
    status = 500;
    var client = client(Duration.ofMillis(200));
    for (int i = 0; i < 20; i++) assertCode(client, "MEMBERSHIP_UNAVAILABLE");

    status = 200;
    Thread.sleep(300);
    // 캐시를 건너뛰도록 호출마다 3초를 넘겨, 반열림 3번과 닫힌 뒤 1번이 모두 user에 가게 한다
    for (int i = 0; i < 4; i++) {
      now.addAndGet(Duration.ofSeconds(3).toNanos());
      assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    }
    assertThat(hits).hasValue(24);
  }

  @Test
  void answersFromUserDoNotOpenBreaker() {
    var client = client();
    status = 401;
    for (int i = 0; i < 25; i++) assertCode(client, "UNAUTHORIZED");
    status = 200;
    body = "{\"member\":false}";
    for (int i = 0; i < 25; i++) assertCode(client, "FORBIDDEN");

    body = MEMBER;
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    assertThat(hits).hasValue(51);
  }

  @Test
  void serverErrorIsNotRetried() {
    status = 500;
    assertCode(client(), "MEMBERSHIP_UNAVAILABLE");
    assertThat(hits).hasValue(1);
  }

  // ---- 소속 확인 캐시 (RS-04, docs/api/user.md 4절) ----

  @Test
  void memberIsRememberedForThreeSeconds() {
    var client = client();
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    now.addAndGet(Duration.ofMillis(2_999).toNanos());
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    assertThat(hits).hasValue(1);
  }

  @Test
  void memberIsAskedAgainAfterThreeSeconds() {
    var client = client();
    client.requireMember(1L, "u1", "Bearer t", null);
    now.addAndGet(Duration.ofSeconds(3).toNanos());
    body = "{\"member\":false}";
    assertCode(client, "FORBIDDEN");
    assertThat(hits).hasValue(2);
  }

  @Test
  void rememberedMemberIsServedWhileUserIsDown() {
    var client = client();
    client.requireMember(1L, "u1", "Bearer t", null);
    status = 500;
    now.addAndGet(Duration.ofSeconds(2).toNanos());
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    now.addAndGet(Duration.ofSeconds(1).toNanos());
    assertCode(client, "MEMBERSHIP_UNAVAILABLE");
  }

  @Test
  void nonMemberIsNotRemembered() {
    var client = client();
    body = "{\"member\":false}";
    assertCode(client, "FORBIDDEN");
    body = MEMBER;
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    assertThat(hits).hasValue(2);
  }

  @Test
  void failureIsNotRemembered() {
    var client = client();
    status = 500;
    assertCode(client, "MEMBERSHIP_UNAVAILABLE");
    status = 200;
    assertThat(client.requireMember(1L, "u1", "Bearer t", null)).isEqualTo("MEMBER");
    assertThat(hits).hasValue(2);
  }

  @Test
  void organizationsAreRememberedSeparately() {
    var client = client();
    client.requireMember(1L, "u1", "Bearer t", null);
    assertThatThrownBy(() -> client.requireMember(2L, "u1", "Bearer t", null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.getCode()).isEqualTo("FORBIDDEN"));
    assertThat(otherOrgHits).hasValue(1);
  }

  @Test
  void cacheHitsAndMissesAreCounted() {
    var client = client();
    client.requireMember(1L, "u1", "Bearer t", null);
    client.requireMember(1L, "u1", "Bearer t", null);
    client.requireMember(1L, "u1", "Bearer t", null);
    assertThat(cacheCount("hit")).isEqualTo(2);
    assertThat(cacheCount("miss")).isEqualTo(1);
  }

  private double cacheCount(String result) {
    return meters
        .get("membership.cache.requests")
        .tag("name", OrganizationMembershipClient.NAME)
        .tag("result", result)
        .counter()
        .count();
  }

  private double retryCalls(String kind) {
    return meters
        .get("resilience4j.retry.calls")
        .tag("name", OrganizationMembershipClient.NAME)
        .tag("kind", kind)
        .functionCounter()
        .count();
  }

  private static void assertCode(OrganizationMembershipClient client, String code) {
    assertThatThrownBy(() -> client.requireMember(1L, "u1", "Bearer t", null))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getCode()).isEqualTo(code));
  }
}
