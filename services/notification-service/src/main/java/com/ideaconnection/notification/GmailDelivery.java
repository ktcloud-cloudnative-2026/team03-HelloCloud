package com.ideaconnection.notification;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Service
class GmailDelivery {
  private final JdbcClient db;
  private final TransactionTemplate transactions;
  private final RestClient http;
  private final String userService;
  private final String directoryToken;
  private final String clientId;
  private final String clientSecret;
  private final String refreshToken;
  private final String sender;

  GmailDelivery(
      JdbcClient db,
      TransactionTemplate transactions,
      @Value("${USER_SERVICE_URL:http://user-service}") String userService,
      @Value("${NOTIFICATION_DIRECTORY_TOKEN:}") String directoryToken,
      @Value("${GMAIL_CLIENT_ID:}") String clientId,
      @Value("${GMAIL_CLIENT_SECRET:}") String clientSecret,
      @Value("${GMAIL_REFRESH_TOKEN:}") String refreshToken,
      @Value("${GMAIL_SENDER:}") String sender) {
    this.db = db;
    this.transactions = transactions;
    this.userService = userService;
    this.directoryToken = directoryToken;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.refreshToken = refreshToken;
    this.sender = sender;
    var factory = new SimpleClientHttpRequestFactory();
    factory.setConnectTimeout(800);
    factory.setReadTimeout(2000);
    this.http = RestClient.builder().requestFactory(factory).build();
  }

  @Scheduled(fixedDelay = 1000)
  void send() {
    if (directoryToken.isBlank()
        || clientId.isBlank()
        || clientSecret.isBlank()
        || refreshToken.isBlank()
        || !emailAddress(sender)) return;
    db.sql(
            """
        update notification_recipients set email_status = 'UNKNOWN'
        where email_status = 'SENDING' and email_next_attempt_at < utc_timestamp(6)
        """)
        .update();
    Job job = transactions.execute(status -> claim());
    if (job == null) return;
    Recipient recipient;
    Token token;
    try {
      recipient =
          http.get()
              .uri(
                  userService
                      + "/internal/users/orgs/{organization}/notification-recipients/{user}",
                  job.orgId(),
                  job.userId())
              .header("X-Notification-Token", directoryToken)
              .retrieve()
              .body(Recipient.class);
      if (recipient == null || !recipient.member() || !emailAddress(recipient.email())) {
        finish(job, "FAILED");
        return;
      }
      var form = new LinkedMultiValueMap<String, String>();
      form.add("client_id", clientId);
      form.add("client_secret", clientSecret);
      form.add("refresh_token", refreshToken);
      form.add("grant_type", "refresh_token");
      token =
          http.post()
              .uri("https://oauth2.googleapis.com/token")
              .contentType(MediaType.APPLICATION_FORM_URLENCODED)
              .body(form)
              .retrieve()
              .body(Token.class);
      if (token == null || token.access_token() == null) {
        retry(job);
        return;
      }
    } catch (RestClientException failure) {
      retry(job);
      return;
    }
    try {
      http.post()
          .uri("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")
          .headers(headers -> headers.setBearerAuth(token.access_token()))
          .contentType(MediaType.APPLICATION_JSON)
          .body(Map.of("raw", mime(sender, recipient.email(), job.title(), job.body())))
          .retrieve()
          .toBodilessEntity();
      finish(job, "SENT");
    } catch (RestClientResponseException response) {
      if (response.getStatusCode().value() == 429) retry(job);
      else finish(job, response.getStatusCode().is4xxClientError() ? "FAILED" : "UNKNOWN");
    } catch (RestClientException uncertain) {
      finish(job, "UNKNOWN");
    }
  }

  private Job claim() {
    Job job =
        db.sql(
                """
        select n.id as notification_id, n.org_id, n.title, n.body, r.user_id, r.email_attempts
        from notification_recipients r join notifications n on n.id = r.notification_id
        join notification_settings s on s.user_id = r.user_id and s.email_enabled
        where n.scheduled_at <= utc_timestamp(6) and n.canceled_at is null
          and r.email_status = 'PENDING' and (r.email_next_attempt_at is null or r.email_next_attempt_at <= utc_timestamp(6))
          and (n.source_reservation_starts_at is null or n.source_reservation_starts_at > utc_timestamp(6))
        order by n.scheduled_at, n.id limit 1 for update skip locked
        """)
            .query(Job.class)
            .optional()
            .orElse(null);
    if (job != null) {
      db.sql(
              """
          update notification_recipients set email_status='SENDING', email_attempts=email_attempts + 1,
          email_next_attempt_at=utc_timestamp(6) + interval 60 second where notification_id=? and user_id=?
          """)
          .param(job.notificationId())
          .param(job.userId())
          .update();
    }
    return job;
  }

  private void retry(Job job) {
    db.sql(
            """
        update notification_recipients set email_status=?, email_next_attempt_at=utc_timestamp(6) + interval 5 second
        where notification_id=? and user_id=? and email_status='SENDING'
        """)
        .param(job.emailAttempts() >= 2 ? "FAILED" : "PENDING")
        .param(job.notificationId())
        .param(job.userId())
        .update();
  }

  private void finish(Job job, String status) {
    db.sql(
            """
        update notification_recipients set email_status=?, email_next_attempt_at=null
        where notification_id=? and user_id=? and email_status='SENDING'
        """)
        .param(status)
        .param(job.notificationId())
        .param(job.userId())
        .update();
  }

  static boolean emailAddress(String value) {
    return value != null
        && value.length() <= 254
        && value.matches("[A-Za-z0-9.!#$%&'+/=?^_{}-]+@[A-Za-z0-9.-]+");
  }

  static String mime(String from, String to, String title, String body) {
    var ascii = Base64.getEncoder();
    String subject = ascii.encodeToString(title.getBytes(StandardCharsets.UTF_8));
    String content = Base64.getMimeEncoder().encodeToString(body.getBytes(StandardCharsets.UTF_8));
    String message =
        "From: "
            + from
            + "\r\nTo: "
            + to
            + "\r\nSubject: =?UTF-8?B?"
            + subject
            + "?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n"
            + "Content-Transfer-Encoding: base64\r\n\r\n"
            + content;
    return Base64.getUrlEncoder()
        .withoutPadding()
        .encodeToString(message.getBytes(StandardCharsets.UTF_8));
  }

  record Recipient(boolean member, String email) {}

  record Token(String access_token) {}

  record Job(
      long notificationId,
      long orgId,
      String title,
      String body,
      String userId,
      int emailAttempts) {}
}
