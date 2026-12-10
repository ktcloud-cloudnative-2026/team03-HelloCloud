package com.ideaconnection.notification;

import com.ideaconnection.common.error.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ReservationReminders {
  static final String PATH = "/internal/notifications/reservation-reminders";
  private final JdbcClient db;
  private final byte[] token;

  ReservationReminders(JdbcClient db, @Value("${NOTIFICATION_REMINDER_TOKEN:}") String token) {
    this.db = db;
    this.token = token.getBytes(StandardCharsets.UTF_8);
  }

  @PostMapping(PATH)
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Transactional
  void receive(
      @RequestHeader(name = "X-Reminder-Token", defaultValue = "") String supplied,
      @RequestBody Reminder reminder) {
    if (token.length == 0
        || !MessageDigest.isEqual(token, supplied.getBytes(StandardCharsets.UTF_8))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "알림 요청 권한이 없습니다.");
    }
    if (reminder.orgId() <= 0
        || reminder.reservationId() <= 0
        || reminder.title() == null
        || reminder.title().isBlank()
        || reminder.roomName() == null
        || reminder.roomName().isBlank()
        || reminder.recipientId() == null
        || reminder.recipientId().isBlank()
        || reminder.startAt() == null) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "회의 알림 요청을 확인해 주세요.");
    }
    var starts = reminder.startAt().withOffsetSameInstant(ZoneOffset.UTC).toLocalDateTime();
    if (!starts.isAfter(LocalDateTime.now(ZoneOffset.UTC))) return;
    db.sql(
            """
        insert into notifications (org_id, sender_id, title, body, scheduled_at,
          source_reservation_id, source_reservation_starts_at)
        values (?, ?, ?, ?, utc_timestamp(6), ?, ?)
        on duplicate key update id = id
        """)
        .param(reminder.orgId())
        .param(reminder.recipientId())
        .param(reminder.title())
        .param(reminder.roomName() + " · " + reminder.startAt())
        .param(reminder.reservationId())
        .param(starts)
        .update();
    db.sql(
            """
        insert into notification_recipients (notification_id, user_id)
        select id, sender_id from notifications
        where source_reservation_id = ? and source_reservation_starts_at = ?
        on duplicate key update read_at = notification_recipients.read_at
        """)
        .param(reminder.reservationId())
        .param(starts)
        .update();
  }

  record Reminder(
      long orgId,
      long reservationId,
      String recipientId,
      String title,
      String roomName,
      OffsetDateTime startAt) {}

  @Configuration
  static class Security {
    @Bean
    @Order(1)
    SecurityFilterChain reminderEndpoint(HttpSecurity http) throws Exception {
      return http.securityMatcher(PATH, AlertWebhook.PATH)
          .csrf(AbstractHttpConfigurer::disable)
          .sessionManagement(
              session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
          .authorizeHttpRequests(requests -> requests.anyRequest().permitAll())
          .build();
    }
  }
}
