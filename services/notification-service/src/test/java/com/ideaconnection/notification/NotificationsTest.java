package com.ideaconnection.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.ideaconnection.common.error.ApiException;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

class NotificationsTest {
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
