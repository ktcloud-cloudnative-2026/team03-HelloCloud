package com.ideaconnection.calendar;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class RoomReminderDispatcherTest {

  private final List<String> requested = new CopyOnWriteArrayList<>();
  private final LocalDateTime now = LocalDateTime.now(ZoneId.of("Asia/Seoul"));
  private volatile boolean notificationDown = true;
  private HttpServer notification;
  private JdbcClient db;
  private RoomReminderDispatcher dispatcher;

  @BeforeEach
  void setUp() throws IOException {
    notification = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    // 제목이 "실패"인 예약만 notificationDown 동안 500을 준다
    notification.createContext(
        "/internal/notifications/reservation-reminders",
        exchange -> {
          String body =
              new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
          boolean failing = body.contains("실패");
          requested.add(failing ? "실패" : "정상");
          exchange.sendResponseHeaders(failing && notificationDown ? 500 : 204, -1);
          exchange.close();
        });
    notification.start();

    db =
        JdbcClient.create(
            new DriverManagerDataSource(
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1"));
    db.sql(
            """
        create table team_calendar_entries (
          id bigint primary key, org_id bigint, author_id varchar(64), title varchar(120),
          room varchar(100), starts_at timestamp, remind_at timestamp)
        """)
        .update();
    dispatcher =
        new RoomReminderDispatcher(
            db, "http://localhost:" + notification.getAddress().getPort(), "test-token");
  }

  @AfterEach
  void tearDown() {
    notification.stop(0);
  }

  @Test
  void aFailingReminderDoesNotBlockTheNextOne() {
    reserve(1, "실패", now.minusSeconds(2));
    reserve(2, "정상", now.minusSeconds(1));

    dispatcher.dispatch();
    dispatcher.dispatch();

    assertThat(requested).containsExactly("실패", "정상");
    assertThat(remindAt(1)).isAfter(now.plusSeconds(10));
    assertThat(remindAt(2)).isNull();
  }

  @Test
  void aFailedReminderIsSentWhenItsRetryTimeComes() {
    reserve(1, "실패", now.minusSeconds(1));
    dispatcher.dispatch();
    notificationDown = false;

    dispatcher.dispatch();
    assertThat(requested).hasSize(1);

    db.sql("update team_calendar_entries set remind_at = ?").param(now.minusSeconds(1)).update();
    dispatcher.dispatch();
    assertThat(requested).hasSize(2);
    assertThat(remindAt(1)).isNull();
  }

  private void reserve(long id, String title, LocalDateTime remindAt) {
    db.sql("insert into team_calendar_entries values (?, 1, 'member', ?, 'A', ?, ?)")
        .param(id)
        .param(title)
        .param(now.plusMinutes(10))
        .param(remindAt)
        .update();
  }

  private LocalDateTime remindAt(long id) {
    return (LocalDateTime)
        db.sql("select remind_at from team_calendar_entries where id = ?")
            .param(id)
            .query((row, number) -> row.getObject(1, LocalDateTime.class))
            .list()
            .get(0);
  }
}
