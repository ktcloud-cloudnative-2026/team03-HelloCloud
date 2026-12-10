package com.ideaconnection.notification;

import com.ideaconnection.common.security.CurrentUser;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/notifications")
class NotificationController {
  private final Notifications notifications;

  NotificationController(Notifications notifications) {
    this.notifications = notifications;
  }

  @GetMapping("/me/channels")
  Channels channels(CurrentUser user) {
    return notifications.channels(user.id());
  }

  @PutMapping("/me/channels")
  Channels channels(CurrentUser user, @RequestBody Channels request) {
    return notifications.channels(user.id(), request);
  }

  @GetMapping("/me/working-hours")
  WorkingHours workingHours(CurrentUser user) {
    return notifications.workingHours(user.id());
  }

  @PutMapping("/me/working-hours")
  WorkingHours workingHours(CurrentUser user, @RequestBody WorkingHours request) {
    return notifications.workingHours(user.id(), request);
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  Receipt send(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String auth,
      @RequestBody Input input) {
    return notifications.create(user.id(), auth, input, false);
  }

  @PostMapping("/scheduled")
  @ResponseStatus(HttpStatus.CREATED)
  Receipt schedule(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String auth,
      @RequestBody Input input) {
    return notifications.create(user.id(), auth, input, true);
  }

  @DeleteMapping("/scheduled/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void cancel(
      CurrentUser user,
      @PathVariable long id,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String auth) {
    notifications.cancel(user.id(), id, auth);
  }

  @GetMapping("/me")
  List<InboxItem> inbox(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String auth,
      @RequestParam long orgId,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return notifications.inbox(orgId, user.id(), auth, page, size);
  }

  @PatchMapping("/me/{id}/read")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void read(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String auth,
      @PathVariable long id) {
    notifications.read(user.id(), auth, id);
  }

  record Channels(Boolean webEnabled, Boolean emailEnabled) {}

  record WorkingHours(LocalTime workStart, LocalTime workEnd, String timeZone) {}

  record Input(
      long orgId,
      String title,
      String body,
      List<String> recipientIds,
      OffsetDateTime scheduledAt) {}

  record Receipt(String id, String scheduledAt) {}

  record InboxItem(String id, String title, String body, String scheduledAt, String readAt) {}
}
