package com.ideaconnection.calendar;

import com.ideaconnection.common.security.CurrentUser;
import com.ideaconnection.common.web.ApiTime;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/calendars/{orgId}")
class CalendarController {

  private static final ZoneId KOREA = ZoneId.of("Asia/Seoul");

  private final CalendarService work;

  CalendarController(CalendarService work) {
    this.work = work;
  }

  @GetMapping("/events")
  List<CalendarResponse> calendar(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @RequestParam(defaultValue = "TEAM") Scope scope,
      @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime from,
      @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime to) {
    return work
        .calendar(orgId, user.id(), koreaTime(from), koreaTime(to), scope, authorization, requestId)
        .stream()
        .map(CalendarResponse::from)
        .toList();
  }

  @PostMapping("/events")
  @ResponseStatus(HttpStatus.CREATED)
  CalendarResponse addEntry(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @RequestBody EntryInput input) {
    return CalendarResponse.from(
        work.saveEntry(orgId, user.id(), null, input, authorization, requestId));
  }

  @PutMapping("/events/{id}")
  CalendarResponse editEntry(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @PathVariable long id,
      @RequestBody EntryInput input) {
    return CalendarResponse.from(
        work.saveEntry(orgId, user.id(), id, input, authorization, requestId));
  }

  @DeleteMapping("/events/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void deleteEntry(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @PathVariable long id) {
    work.deleteEntry(orgId, user.id(), id, authorization, requestId);
  }

  enum Scope {
    TEAM,
    PERSONAL
  }

  record EntryInput(
      String title,
      String room,
      OffsetDateTime startsAt,
      OffsetDateTime endsAt,
      Scope scope,
      Integer reminderMinutesBefore) {}

  static LocalDateTime koreaTime(OffsetDateTime value) {
    return value == null ? null : value.atZoneSameInstant(KOREA).toLocalDateTime();
  }

  record CalendarResponse(
      String id,
      String title,
      String room,
      String startsAt,
      String endsAt,
      String authorId,
      Scope scope,
      int reminderMinutesBefore) {
    static CalendarResponse from(CalendarService.Entry entry) {
      return new CalendarResponse(
          Long.toString(entry.id()),
          entry.title(),
          entry.room(),
          ApiTime.format(entry.startsAt().atZone(KOREA).toInstant()),
          ApiTime.format(entry.endsAt().atZone(KOREA).toInstant()),
          entry.authorId(),
          entry.personal() ? Scope.PERSONAL : Scope.TEAM,
          entry.reminderMinutesBefore());
    }
  }
}
