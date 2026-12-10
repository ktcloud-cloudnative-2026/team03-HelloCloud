package com.ideaconnection.calendar;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class CalendarServiceTest {

  @Test
  void defaultsToTenMinutesForRoomReservationsAndAllowsDisabling() {
    assertThat(CalendarService.reminderMinutes(null, "A", false, null)).isEqualTo(10);
    assertThat(CalendarService.reminderMinutes(15, "A", false, null)).isEqualTo(15);
    assertThat(CalendarService.reminderMinutes(0, "A", false, null)).isZero();
    assertThat(CalendarService.reminderMinutes(null, "", true, null)).isZero();
    assertThatThrownBy(() -> CalendarService.reminderMinutes(15, "A", true, null))
        .isInstanceOf(ApiException.class);
  }

  @Test
  void comparesTheActualInstantsBeforeWritingAnEvent() {
    JdbcClient jdbc = mock(JdbcClient.class);
    CalendarService calendar = new CalendarService(jdbc, mock(OrganizationMembershipClient.class));
    var entry =
        new CalendarController.EntryInput(
            "일정",
            "A",
            OffsetDateTime.parse("2026-12-08T10:00+09:00"),
            OffsetDateTime.parse("2026-12-08T01:00Z"),
            null,
            null);

    assertThatThrownBy(() -> calendar.saveEntry(1, "member", null, entry, "Bearer test", "req"))
        .isInstanceOf(ApiException.class)
        .hasMessageContaining("시작과 종료 시각");
    verifyNoInteractions(jdbc);
  }
}
