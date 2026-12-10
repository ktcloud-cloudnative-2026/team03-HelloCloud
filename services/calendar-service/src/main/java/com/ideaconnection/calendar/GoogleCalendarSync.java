package com.ideaconnection.calendar;

import com.ideaconnection.common.error.ApiException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.util.UriComponentsBuilder;

@Service
class GoogleCalendarSync {
  private static final String TOKEN = "https://oauth2.googleapis.com/token";
  private static final String EVENTS =
      "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
  private final JdbcClient db;
  private final RestClient http;
  private final String id;
  private final String secret;
  private final String redirect;
  private final SecretKeySpec encryption;
  private final SecureRandom random = new SecureRandom();

  GoogleCalendarSync(
      JdbcClient db,
      @Value("${GOOGLE_CALENDAR_CLIENT_ID:}") String id,
      @Value("${GOOGLE_CALENDAR_CLIENT_SECRET:}") String secret,
      @Value("${GOOGLE_CALENDAR_REDIRECT_URI:}") String redirect,
      @Value("${GOOGLE_CALENDAR_TOKEN_KEY:}") String key) {
    this.db = db;
    this.id = id;
    this.secret = secret;
    this.redirect = redirect;
    byte[] decoded = key.isBlank() ? new byte[0] : Base64.getDecoder().decode(key);
    if (decoded.length != 0 && decoded.length != 32) {
      throw new IllegalArgumentException(
          "GOOGLE_CALENDAR_TOKEN_KEY must be a 32-byte base64 value");
    }
    this.encryption = decoded.length == 32 ? new SecretKeySpec(decoded, "AES") : null;
    var factory = new SimpleClientHttpRequestFactory();
    factory.setConnectTimeout(800);
    factory.setReadTimeout(2000);
    this.http = RestClient.builder().requestFactory(factory).build();
  }

  boolean configured() {
    return encryption != null && !id.isBlank() && !secret.isBlank() && !redirect.isBlank();
  }

  boolean connected(String user) {
    return db.sql("select user_id from google_connections where user_id = ?")
        .param(user)
        .query(String.class)
        .optional()
        .isPresent();
  }

  @Transactional
  String authorize(String user) {
    requireConfiguration();
    UUID state = UUID.randomUUID();
    db.sql("delete from google_auth_states where expires_at < now()").update();
    db.sql("insert into google_auth_states values (?, ?, now() + interval '10 minutes')")
        .param(state)
        .param(user)
        .update();
    return UriComponentsBuilder.fromUriString("https://accounts.google.com/o/oauth2/v2/auth")
        .queryParam("client_id", id)
        .queryParam("redirect_uri", redirect)
        .queryParam("scope", "https://www.googleapis.com/auth/calendar.events.owned")
        .queryParam("response_type", "code")
        .queryParam("state", state)
        .queryParam("access_type", "offline")
        .queryParam("prompt", "consent")
        .build()
        .encode()
        .toUriString();
  }

  void connect(UUID state, String code) {
    requireConfiguration();
    String user =
        db.sql(
                "delete from google_auth_states where nonce = ? and expires_at > now() returning user_id")
            .param(state)
            .query(String.class)
            .optional()
            .orElseThrow(
                () ->
                    new ApiException(
                        HttpStatus.BAD_REQUEST,
                        "OAUTH_STATE_INVALID",
                        "다시 Google Calendar 연동을 시작해 주세요."));
    Token tokens;
    try {
      tokens =
          token(Map.of("code", code, "redirect_uri", redirect, "grant_type", "authorization_code"));
    } catch (RestClientException failed) {
      throw new ApiException(
          HttpStatus.BAD_GATEWAY, "GOOGLE_AUTH_FAILED", "Google Calendar 승인을 완료하지 못했습니다.");
    }
    if (tokens == null || tokens.refresh_token() == null) {
      throw new ApiException(
          HttpStatus.BAD_GATEWAY, "GOOGLE_AUTH_FAILED", "Google Calendar 승인을 완료하지 못했습니다.");
    }
    db.sql(
            """
        insert into google_connections (user_id, refresh_token) values (?, ?)
        on conflict (user_id) do update set refresh_token = excluded.refresh_token
        """)
        .param(user)
        .param(encrypt(tokens.refresh_token()))
        .update();
  }

  void disconnect(String user) {
    db.sql("delete from google_connections where user_id = ?").param(user).update();
  }

  @Scheduled(fixedDelay = 1000)
  @Transactional
  public void dispatch() {
    if (!configured()) return;
    Job job =
        db.sql(
                """
        select j.event_id, j.title, j.room, j.starts_at, j.ends_at, j.canceled, c.refresh_token
        from google_sync_jobs j join google_connections c using (user_id)
        where j.next_attempt_at <= now() and j.attempts < 8
        order by j.next_attempt_at, j.event_id limit 1 for update of j skip locked
        """)
            .query(Job.class)
            .optional()
            .orElse(null);
    if (job == null) return;
    try {
      Token access =
          token(
              Map.of("refresh_token", decrypt(job.refreshToken()), "grant_type", "refresh_token"));
      if (access == null || access.access_token() == null)
        throw new IllegalStateException("Google access token missing");
      sync(job, access.access_token());
      db.sql("delete from google_sync_jobs where event_id = ?").param(job.eventId()).update();
    } catch (RestClientException | IllegalStateException failure) {
      db.sql(
              """
          update google_sync_jobs set attempts = attempts + 1, next_attempt_at = now() + interval '15 seconds'
          where event_id = ?
          """)
          .param(job.eventId())
          .update();
    }
  }

  private Token token(Map<String, String> values) {
    var form = new LinkedMultiValueMap<String, String>();
    values.forEach(form::add);
    form.add("client_id", id);
    form.add("client_secret", secret);
    return http.post()
        .uri(TOKEN)
        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
        .body(form)
        .retrieve()
        .body(Token.class);
  }

  private void sync(Job job, String access) {
    String event = job.eventId().toString().replace("-", "");
    URI uri = URI.create(EVENTS + "/" + event + "?sendUpdates=none");
    if (job.canceled()) {
      try {
        http.delete()
            .uri(uri)
            .headers(headers -> headers.setBearerAuth(access))
            .retrieve()
            .toBodilessEntity();
      } catch (RestClientResponseException error) {
        int status = error.getStatusCode().value();
        if (status != 404 && status != 410) throw error;
      }
      return;
    }
    Map<String, Object> data =
        Map.of(
            "id",
            event,
            "summary",
            job.title(),
            "location",
            job.room(),
            "start",
            Map.of("dateTime", job.startsAt().atZone(KOREA).toOffsetDateTime().toString()),
            "end",
            Map.of("dateTime", job.endsAt().atZone(KOREA).toOffsetDateTime().toString()));
    try {
      http.put()
          .uri(uri)
          .headers(headers -> headers.setBearerAuth(access))
          .contentType(MediaType.APPLICATION_JSON)
          .body(data)
          .retrieve()
          .toBodilessEntity();
    } catch (RestClientResponseException missing) {
      if (missing.getStatusCode().value() != 404) throw missing;
      http.post()
          .uri(EVENTS + "?sendUpdates=none")
          .headers(headers -> headers.setBearerAuth(access))
          .contentType(MediaType.APPLICATION_JSON)
          .body(data)
          .retrieve()
          .toBodilessEntity();
    }
  }

  private String encrypt(String token) {
    byte[] nonce = new byte[12];
    random.nextBytes(nonce);
    byte[] encrypted = crypt(Cipher.ENCRYPT_MODE, nonce, token.getBytes(StandardCharsets.UTF_8));
    return Base64.getEncoder()
        .encodeToString(
            ByteBuffer.allocate(nonce.length + encrypted.length).put(nonce).put(encrypted).array());
  }

  private String decrypt(String stored) {
    ByteBuffer value = ByteBuffer.wrap(Base64.getDecoder().decode(stored));
    byte[] nonce = new byte[12];
    value.get(nonce);
    byte[] encrypted = new byte[value.remaining()];
    value.get(encrypted);
    return new String(crypt(Cipher.DECRYPT_MODE, nonce, encrypted), StandardCharsets.UTF_8);
  }

  private byte[] crypt(int mode, byte[] nonce, byte[] value) {
    try {
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(mode, encryption, new GCMParameterSpec(128, nonce));
      return cipher.doFinal(value);
    } catch (GeneralSecurityException error) {
      throw new IllegalStateException("Google Calendar token storage error", error);
    }
  }

  private void requireConfiguration() {
    if (!configured())
      throw new ApiException(
          HttpStatus.SERVICE_UNAVAILABLE, "GOOGLE_NOT_CONFIGURED", "Google Calendar 연결을 준비 중입니다.");
  }

  record Token(String access_token, String refresh_token) {}

  record Job(
      UUID eventId,
      String title,
      String room,
      LocalDateTime startsAt,
      LocalDateTime endsAt,
      boolean canceled,
      String refreshToken) {}
}
