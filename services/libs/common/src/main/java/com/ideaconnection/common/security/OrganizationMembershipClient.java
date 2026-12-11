package com.ideaconnection.common.security;

import com.ideaconnection.common.error.ApiException;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.micrometer.tagged.TaggedCircuitBreakerMetrics;
import io.github.resilience4j.micrometer.tagged.TaggedRetryMetrics;
import io.github.resilience4j.retry.Retry;
import io.github.resilience4j.retry.RetryConfig;
import io.github.resilience4j.retry.RetryRegistry;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.ConnectException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.ObjectMapper;

/**
 * user-service에 조직 소속을 묻는다. 기준은 docs/advanced/resilience.md 3 · 4절(A).
 *
 * <p>차단기가 바깥, 다시 시도가 안쪽이라 사용자 요청 하나는 차단기에 1건으로 센다. 소속을 모르면 막는다(503).
 */
public class OrganizationMembershipClient {

  /** 지표의 name 태그. Grafana 패널이 이 이름으로 찾는다. */
  public static final String NAME = "user-membership";

  private static final Duration TIMEOUT = Duration.ofSeconds(1);

  private final HttpClient http =
      HttpClient.newBuilder()
          .connectTimeout(TIMEOUT)
          .followRedirects(HttpClient.Redirect.NEVER)
          .build();
  private final String baseUrl;
  private final ObjectMapper mapper;
  private final CircuitBreaker breaker;
  private final Retry retry;

  public OrganizationMembershipClient(String baseUrl, ObjectMapper mapper, MeterRegistry meters) {
    this(baseUrl, mapper, meters, Duration.ofSeconds(10));
  }

  OrganizationMembershipClient(
      String baseUrl, ObjectMapper mapper, MeterRegistry meters, Duration openDuration) {
    this.baseUrl = baseUrl;
    this.mapper = mapper;
    var breakers =
        CircuitBreakerRegistry.of(
            CircuitBreakerConfig.custom()
                .slidingWindowType(CircuitBreakerConfig.SlidingWindowType.COUNT_BASED)
                .slidingWindowSize(20)
                .minimumNumberOfCalls(20)
                .failureRateThreshold(50)
                .slowCallDurationThreshold(TIMEOUT)
                .slowCallRateThreshold(50)
                .waitDurationInOpenState(openDuration)
                .permittedNumberOfCallsInHalfOpenState(3)
                // user가 답하지 못한 것만 센다. 401 · 403(ApiException)은 user가 정상으로 답한 것이다
                .recordException(e -> e instanceof Unavailable)
                .ignoreExceptions(ApiException.class)
                .build());
    var retries =
        RetryRegistry.of(
            RetryConfig.custom()
                .maxAttempts(2)
                .waitDuration(Duration.ofMillis(100))
                // 시간 초과는 다시 보내지 않는다. 느린 user에 요청을 더 얹게 된다
                .retryOnException(e -> e instanceof Unavailable u && u.retryable)
                .build());
    this.breaker = breakers.circuitBreaker(NAME);
    this.retry = retries.retry(NAME);
    TaggedCircuitBreakerMetrics.ofCircuitBreakerRegistry(breakers).bindTo(meters);
    TaggedRetryMetrics.ofRetryRegistry(retries).bindTo(meters);
  }

  public String requireMember(long orgId, String userId, String authorization, String requestId) {
    String role = findRole(orgId, userId, authorization, requestId);
    if (role == null) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "이 조직의 멤버가 아닙니다.");
    }
    return role;
  }

  public String findRole(long orgId, String userId, String authorization, String requestId) {
    try {
      return breaker.executeSupplier(
          Retry.decorateSupplier(retry, () -> ask(orgId, userId, authorization, requestId)));
    } catch (Unavailable | CallNotPermittedException e) {
      throw unavailable();
    }
  }

  private String ask(long orgId, String userId, String authorization, String requestId) {
    var builder =
        HttpRequest.newBuilder(
                URI.create(
                    baseUrl
                        + "/internal/users/orgs/"
                        + orgId
                        + "/members/"
                        + URLEncoder.encode(userId, StandardCharsets.UTF_8)))
            .timeout(TIMEOUT)
            .header("Authorization", authorization)
            .GET();
    if (requestId != null) builder.header("X-Request-Id", requestId);
    HttpResponse<String> response;
    try {
      response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    } catch (ConnectException e) {
      // 연결 거부는 바로 드러나 남은 시간 안에 한 번 더 보낼 수 있다
      throw new Unavailable(true);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new Unavailable(false);
    } catch (Exception e) {
      throw new Unavailable(false);
    }
    int status = response.statusCode();
    if (status == 401)
      throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "로그인이 필요합니다.");
    if (status == 403) throw unavailable();
    if (status == 503) throw new Unavailable(true);
    if (status != 200) throw new Unavailable(false);
    try {
      var data = mapper.readTree(response.body());
      if (!data.path("member").isBoolean()) throw new Unavailable(false);
      if (!data.path("member").asBoolean()) return null;
      String role = data.path("role").asText();
      if (!"OWNER".equals(role) && !"MEMBER".equals(role)) throw new Unavailable(false);
      return role;
    } catch (Unavailable e) {
      throw e;
    } catch (Exception e) {
      throw new Unavailable(false);
    }
  }

  private static ApiException unavailable() {
    return new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE, "MEMBERSHIP_UNAVAILABLE", "조직 소속을 확인할 수 없습니다.");
  }

  /** user가 답하지 못한 실패. 밖으로는 503 MEMBERSHIP_UNAVAILABLE로 바뀐다. */
  private static final class Unavailable extends RuntimeException {
    private final boolean retryable;

    Unavailable(boolean retryable) {
      super(null, null, false, false);
      this.retryable = retryable;
    }
  }
}
