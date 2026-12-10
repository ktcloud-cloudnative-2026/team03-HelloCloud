package com.ideaconnection.notification;

import com.ideaconnection.common.error.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@RestController
class AlertWebhook {
  static final String PATH = "/internal/notifications/alertmanager";

  private final byte[] alertToken;
  private final String organization;
  private final String channel;
  private final RestClient chat;

  AlertWebhook(
      @Value("${NOTIFICATION_ALERT_TOKEN:}") String alertToken,
      @Value("${CHAT_ALERT_TOKEN:}") String chatToken,
      @Value("${ALERT_ORG_ID:}") String organization,
      @Value("${ALERT_CHANNEL_ID:}") String channel,
      @Value("${CHAT_SERVICE_URL:http://chat-service}") String url) {
    this.alertToken = ("Bearer " + alertToken).getBytes(StandardCharsets.UTF_8);
    this.organization = organization;
    this.channel = channel;
    var factory = new SimpleClientHttpRequestFactory();
    factory.setConnectTimeout(600);
    factory.setReadTimeout(1500);
    this.chat =
        RestClient.builder()
            .baseUrl(url)
            .requestFactory(factory)
            .defaultHeader("X-Alert-Token", chatToken)
            .build();
  }

  @PostMapping(PATH)
  void receive(
      @RequestHeader(name = "Authorization", defaultValue = "") String auth,
      @RequestBody Envelope input) {
    if (alertToken.length == "Bearer ".length()
        || !MessageDigest.isEqual(alertToken, auth.getBytes(StandardCharsets.UTF_8))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "장애 알림 요청 권한이 없습니다.");
    }
    if (organization.isBlank() || channel.isBlank()) {
      throw new ApiException(
          HttpStatus.SERVICE_UNAVAILABLE, "ALERT_CHANNEL_UNAVAILABLE", "장애 채널 설정이 필요합니다.");
    }
    if (input.alerts() == null || input.alerts().size() > 50) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "장애 알림 요청을 확인해 주세요.");
    }
    for (Alert alert : input.alerts()) {
      String id = eventId(alert);
      var labels = alert.labels() == null ? Map.<String, String>of() : alert.labels();
      var annotations =
          alert.annotations() == null ? Map.<String, String>of() : alert.annotations();
      String text =
          "["
              + alert.status()
              + "] "
              + labels.getOrDefault("alertname", "경보")
              + " · "
              + annotations.getOrDefault("summary", "");
      try {
        chat.post()
            .uri("/internal/chat/channels/{id}/system-messages", channel)
            .body(
                Map.of(
                    "orgId",
                    organization,
                    "alertFingerprint",
                    id,
                    "text",
                    text.substring(0, Math.min(text.length(), 4000))))
            .retrieve()
            .toBodilessEntity();
      } catch (RestClientException error) {
        throw new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE, "ALERT_CHANNEL_UNAVAILABLE", "장애 채널에 전달할 수 없습니다.");
      }
    }
  }

  static String eventId(Alert alert) {
    if (alert == null
        || alert.fingerprint() == null
        || alert.startsAt() == null
        || alert.status() == null) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "경보 ID와 시각을 확인해 주세요.");
    }
    try {
      byte[] key =
          (alert.fingerprint() + "|" + alert.startsAt() + "|" + alert.status())
              .getBytes(StandardCharsets.UTF_8);
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  record Envelope(List<Alert> alerts) {}

  record Alert(
      String fingerprint,
      String startsAt,
      String status,
      Map<String, String> labels,
      Map<String, String> annotations) {}
}
