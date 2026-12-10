package com.ideaconnection.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ideaconnection.common.error.ApiException;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.simple.JdbcClient;

class NotificationsTest {
  @Test
  void savesAllFourWorkingHoursColumns() throws Exception {
    var dataSource = mock(DataSource.class);
    var connection = mock(Connection.class);
    var statement = mock(PreparedStatement.class);
    when(dataSource.getConnection()).thenReturn(connection);
    when(connection.prepareStatement(anyString())).thenReturn(statement);
    when(statement.executeUpdate()).thenReturn(1);
    var notifications = new Notifications(JdbcClient.create(dataSource), null);
    var hours =
        new NotificationController.WorkingHours(
            LocalTime.of(9, 30), LocalTime.of(18, 15), "Asia/Seoul");

    assertThat(notifications.workingHours("owner", hours)).isEqualTo(hours);
    var sql = ArgumentCaptor.forClass(String.class);
    verify(connection).prepareStatement(sql.capture());
    assertThat(sql.getValue())
        .contains("(user_id, work_start, work_end, time_zone) values (?, ?, ?, ?)");
    verify(statement).executeUpdate();
  }

  @Test
  void schedulesInUtcAndRejectsPastTimes() {
    var now = LocalDateTime.parse("2026-12-09T03:00:00");
    var request =
        new NotificationController.Input(
            1, "", "", List.of("user"), OffsetDateTime.parse("2026-12-09T13:00:00+09:00"));
    assertThat(Notifications.deliveryTime(request, true, now)).isEqualTo(now.plusHours(1));
    assertThat(Notifications.deliveryTime(request, false, now)).isEqualTo(now);
    assertThatThrownBy(() -> Notifications.deliveryTime(request, true, now.plusHours(2)))
        .isInstanceOf(ApiException.class);
  }
}
