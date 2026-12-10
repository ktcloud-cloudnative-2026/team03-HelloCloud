package com.ideaconnection.calendar;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class CalendarService {

  private static final String ENTRIES =
      "select id, title, room, starts_at, ends_at, author_id, personal, reminder_minutes_before from team_calendar_entries";

  private final JdbcClient jdbc;
  private final OrganizationMembershipClient organizations;

  CalendarService(JdbcClient jdbc, OrganizationMembershipClient organizations) {
    this.jdbc = jdbc;
    this.organizations = organizations;
  }

  List<Entry> calendar(
      long org,
      String user,
      LocalDateTime from,
      LocalDateTime to,
      CalendarController.Scope scope,
      String authorization,
      String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    requirePeriod(from, to);
    return jdbc.sql(
            ENTRIES
                + """
             where org_id = :org and starts_at < :stop and ends_at > :start
             and personal = :personal and (not personal or author_id = :user)
             order by starts_at, id
            """)
        .param("org", org)
        .param("stop", to)
        .param("start", from)
        .param("personal", scope == CalendarController.Scope.PERSONAL)
        .param("user", user)
        .query(Entry.class)
        .list();
  }

  @Transactional
  Entry saveEntry(
      long org,
      String user,
      Long id,
      CalendarController.EntryInput input,
      String authorization,
      String requestId) {
    String role = organizations.requireMember(org, user, authorization, requestId);
    String title = title(input.title());
    String room = text(input.room(), 100);
    LocalDateTime starts = CalendarController.koreaTime(input.startsAt());
    LocalDateTime ends = CalendarController.koreaTime(input.endsAt());
    requirePeriod(starts, ends);
    Entry previous = id == null ? null : writableEntry(org, user, id, role);
    String author = previous == null ? user : previous.authorId();
    boolean personal =
        input.scope() == null
            ? previous != null && previous.personal()
            : input.scope() == CalendarController.Scope.PERSONAL;
    if (previous != null && personal != previous.personal() && !author.equals(user)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "작성자만 일정 공개 범위를 바꿀 수 있습니다.");
    }
    int reminder = reminderMinutes(input.reminderMinutesBefore(), room, personal, previous);
    LocalDateTime remindAt = reminder == 0 ? null : starts.minusMinutes(reminder);
    try {
      if (id == null) {
        id =
            jdbc.sql(
                    """
            insert into team_calendar_entries
                (org_id, title, room, starts_at, ends_at, author_id, personal,
                 reminder_minutes_before, remind_at)
            values (?, ?, ?, ?, ?, ?, ?, ?, ?) returning id
            """)
                .param(org)
                .param(title)
                .param(room)
                .param(starts)
                .param(ends)
                .param(author)
                .param(personal)
                .param(reminder)
                .param(remindAt)
                .query(Long.class)
                .single();
      } else {
        requireUpdated(
            jdbc.sql(
                    """
            update team_calendar_entries
            set title = ?, room = ?, starts_at = ?, ends_at = ?, personal = ?,
                reminder_minutes_before = ?, remind_at = ?
            where org_id = ? and id = ?
            """)
                .param(title)
                .param(room)
                .param(starts)
                .param(ends)
                .param(personal)
                .param(reminder)
                .param(remindAt)
                .param(org)
                .param(id)
                .update());
      }
    } catch (DataIntegrityViolationException error) {
      if (error.getMostSpecificCause() instanceof SQLException cause
          && "23P01".equals(cause.getSQLState())) {
        throw new ApiException(HttpStatus.CONFLICT, "ROOM_ALREADY_BOOKED", "이 시간에 이미 예약된 회의실입니다.");
      }
      throw error;
    }
    return new Entry(id, title, room, starts, ends, author, personal, reminder);
  }

  @Transactional
  void deleteEntry(long org, String user, long id, String authorization, String requestId) {
    String role = organizations.requireMember(org, user, authorization, requestId);
    writableEntry(org, user, id, role);
    requireUpdated(
        jdbc.sql("delete from team_calendar_entries where org_id = ? and id = ?")
            .param(org)
            .param(id)
            .update());
  }

  private Entry writableEntry(long org, String user, long id, String role) {
    Entry entry =
        jdbc.sql(
                ENTRIES
                    + " where org_id = ? and id = ? and (not personal or author_id = ?) for update")
            .param(org)
            .param(id)
            .param(user)
            .query(Entry.class)
            .optional()
            .orElseThrow(CalendarService::notFound);
    if (!entry.authorId().equals(user) && !"OWNER".equals(role)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "작성자 또는 조직 소유자만 수정할 수 있습니다.");
    }
    return entry;
  }

  static int reminderMinutes(Integer input, String room, boolean personal, Entry previous) {
    if (personal && !room.isEmpty()) {
      throw badRequest("회의실 예약은 팀 일정에만 만들 수 있습니다.");
    }
    if (input != null && input < 0) {
      throw badRequest("알림 시각은 0분 이상이어야 합니다.");
    }
    if (room.isEmpty()) {
      if (input != null && input != 0) {
        throw badRequest("회의실 예약에서 알림을 설정할 수 있습니다.");
      }
      return 0;
    }
    if (input != null) {
      return input;
    }
    return previous == null || previous.room().isEmpty() ? 10 : previous.reminderMinutesBefore();
  }

  private static void requireUpdated(int count) {
    if (count == 0) {
      throw notFound();
    }
  }

  private static void requirePeriod(LocalDateTime from, LocalDateTime to) {
    if (from == null
        || to == null
        || !from.isBefore(to)
        || from.getNano() != 0
        || to.getNano() != 0
        || from.getYear() < 1000
        || to.getYear() > 9999) {
      throw badRequest("시작과 종료 시각을 올바르게 입력해 주세요.");
    }
  }

  private static String title(String value) {
    String result = text(value, 120);
    if (result.isEmpty()) {
      throw badRequest("제목을 입력해 주세요.");
    }
    return result;
  }

  private static String text(String value, int maxLength) {
    String result = value == null ? "" : value.strip();
    if (result.codePointCount(0, result.length()) > maxLength) {
      throw badRequest("최대 입력 길이를 초과했습니다.");
    }
    return result;
  }

  private static ApiException badRequest(String message) {
    return new ApiException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", message);
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "항목을 찾을 수 없습니다.");
  }

  record Entry(
      long id,
      String title,
      String room,
      LocalDateTime startsAt,
      LocalDateTime endsAt,
      String authorId,
      boolean personal,
      int reminderMinutesBefore) {}
}
