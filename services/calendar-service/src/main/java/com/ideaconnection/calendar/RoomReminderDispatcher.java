package com.ideaconnection.calendar;

import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Service
class RoomReminderDispatcher {
  private static final Logger log = LoggerFactory.getLogger(RoomReminderDispatcher.class);
  private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");
  private static final int RETRY_SECONDS = 15;

  private final JdbcClient db;
  private final RestClient client;
  private final boolean enabled;

  RoomReminderDispatcher(
      JdbcClient db,
      @Value("${NOTIFICATION_SERVICE_URL:http://notification-service}") String url,
      @Value("${NOTIFICATION_REMINDER_TOKEN:}") String token) {
    this.db = db;
    this.enabled = !token.isBlank();
    var factory = new SimpleClientHttpRequestFactory();
    factory.setConnectTimeout(700);
    factory.setReadTimeout(1000);
    this.client =
        RestClient.builder()
            .baseUrl(url)
            .requestFactory(factory)
            .defaultHeader("X-Reminder-Token", token)
            .build();
  }

  @Scheduled(fixedDelay = 1000)
  @Transactional
  public void dispatch() {
    if (!enabled) return;
    LocalDateTime now = LocalDateTime.now(KOREA);
    var due =
        db.sql(
                """
        select id, org_id, author_id, title, room, starts_at
        from team_calendar_entries
        where remind_at <= ? and starts_at > ?
        order by remind_at, id limit 1 for update skip locked
        """)
            .param(now)
            .param(now)
            .query(Pending.class)
            .optional();
    if (due.isEmpty()) return;

    var entry = due.get();
    var reminder =
        new Reminder(
            entry.orgId(),
            entry.id(),
            entry.authorId(),
            entry.title(),
            entry.room(),
            entry.startsAt().atZone(KOREA).toOffsetDateTime());
    try {
      client
          .post()
          .uri("/internal/notifications/reservation-reminders")
          .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
          .body(reminder)
          .retrieve()
          .toBodilessEntity();
    } catch (RestClientException failure) {
      // 시각을 미루지 않으면 이 예약이 계속 맨 앞에 남아 뒤의 알림을 막는다
      log.warn("회의 알림 전달 실패, {}초 뒤 다시 시도: 예약 {}", RETRY_SECONDS, entry.id(), failure);
      db.sql("update team_calendar_entries set remind_at = ? where id = ?")
          .param(LocalDateTime.now(KOREA).plusSeconds(RETRY_SECONDS))
          .param(entry.id())
          .update();
      return;
    }
    db.sql("update team_calendar_entries set remind_at = null where id = ?")
        .param(entry.id())
        .update();
  }

  record Pending(
      long id, long orgId, String authorId, String title, String room, LocalDateTime startsAt) {}

  record Reminder(
      long orgId,
      long reservationId,
      String recipientId,
      String title,
      String roomName,
      OffsetDateTime startAt) {}
}
