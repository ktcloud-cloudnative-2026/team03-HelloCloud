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
      "select id, title, room, starts_at, ends_at, author_id from team_calendar_entries";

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
      String authorization,
      String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    requirePeriod(from, to);
    return jdbc.sql(
            ENTRIES + " where org_id = ? and starts_at < ? and ends_at > ? order by starts_at, id")
        .param(org)
        .param(to)
        .param(from)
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
    String author = id == null ? user : writableEntry(org, user, id, role).authorId();
    try {
      if (id == null) {
        id =
            jdbc.sql(
                    """
            insert into team_calendar_entries (org_id, title, room, starts_at, ends_at, author_id)
            values (?, ?, ?, ?, ?, ?) returning id
            """)
                .param(org)
                .param(title)
                .param(room)
                .param(starts)
                .param(ends)
                .param(author)
                .query(Long.class)
                .single();
      } else {
        requireUpdated(
            jdbc.sql(
                    """
            update team_calendar_entries set title = ?, room = ?, starts_at = ?, ends_at = ?
            where org_id = ? and id = ?
            """)
                .param(title)
                .param(room)
                .param(starts)
                .param(ends)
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
    return new Entry(id, title, room, starts, ends, author);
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
        jdbc.sql(ENTRIES + " where org_id = ? and id = ? for update")
            .param(org)
            .param(id)
            .query(Entry.class)
            .optional()
            .orElseThrow(CalendarService::notFound);
    if (!entry.authorId().equals(user) && !"OWNER".equals(role)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "작성자 또는 조직 소유자만 수정할 수 있습니다.");
    }
    return entry;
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
      String authorId) {}
}
