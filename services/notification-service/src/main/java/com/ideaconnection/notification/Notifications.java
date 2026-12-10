package com.ideaconnection.notification;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import com.ideaconnection.notification.NotificationController.Channels;
import com.ideaconnection.notification.NotificationController.InboxItem;
import com.ideaconnection.notification.NotificationController.Input;
import com.ideaconnection.notification.NotificationController.Receipt;
import com.ideaconnection.notification.NotificationController.WorkingHours;
import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class Notifications {
  private static final Channels DEFAULT_CHANNELS = new Channels(true, false);
  private static final WorkingHours DEFAULT_HOURS =
      new WorkingHours(LocalTime.of(9, 0), LocalTime.of(18, 0), "Asia/Seoul");

  private final JdbcClient db;
  private final OrganizationMembershipClient organizations;

  Notifications(JdbcClient db, OrganizationMembershipClient organizations) {
    this.db = db;
    this.organizations = organizations;
  }

  Channels channels(String user) {
    return db.sql("select web_enabled, email_enabled from notification_settings where user_id = ?")
        .param(user)
        .query(Channels.class)
        .optional()
        .orElse(DEFAULT_CHANNELS);
  }

  Channels channels(String user, Channels request) {
    if (request.webEnabled() == null || request.emailEnabled() == null) {
      throw badRequest("웹과 이메일 수신 설정이 필요합니다.");
    }
    db.sql(
            """
        insert into notification_settings (user_id, web_enabled, email_enabled) values (?, ?, ?)
        as incoming on duplicate key update web_enabled = incoming.web_enabled,
        email_enabled = incoming.email_enabled
        """)
        .param(user)
        .param(request.webEnabled())
        .param(request.emailEnabled())
        .update();
    return request;
  }

  WorkingHours workingHours(String user) {
    return db.sql(
            "select work_start, work_end, time_zone from notification_settings where user_id = ?")
        .param(user)
        .query(WorkingHours.class)
        .optional()
        .orElse(DEFAULT_HOURS);
  }

  WorkingHours workingHours(String user, WorkingHours request) {
    if (request.workStart() == null
        || request.workEnd() == null
        || !request.workStart().isBefore(request.workEnd())
        || request.timeZone() == null) {
      throw badRequest("근무 시작과 종료 시각을 확인해 주세요.");
    }
    try {
      ZoneId.of(required(request.timeZone(), 64));
    } catch (DateTimeException invalid) {
      throw badRequest("올바른 시간대를 입력해 주세요.");
    }
    db.sql(
            """
        insert into notification_settings (user_id, work_start, work_end, time_zone) values (?, ?, ?, ?)
        as incoming on duplicate key update work_start = incoming.work_start,
        work_end = incoming.work_end, time_zone = incoming.time_zone
        """)
        .param(user)
        .param(request.workStart())
        .param(request.workEnd())
        .param(request.timeZone())
        .update();
    return request;
  }

  @Transactional
  Receipt create(String sender, String auth, Input input, boolean scheduled) {
    String title = required(input.title(), 120);
    String body = required(input.body(), 4000);
    LocalDateTime due = deliveryTime(input, scheduled, LocalDateTime.now(ZoneOffset.UTC));
    if (input.recipientIds() == null
        || input.recipientIds().isEmpty()
        || input.recipientIds().size() > 100) {
      throw badRequest("수신자를 1명 이상 100명 이하로 지정해 주세요.");
    }

    organizations.requireMember(input.orgId(), sender, auth, null);
    var recipients = new LinkedHashSet<String>();
    for (String raw : input.recipientIds()) {
      String recipient = required(raw, 64);
      if (recipients.add(recipient))
        organizations.requireMember(input.orgId(), recipient, auth, null);
    }

    GeneratedKeyHolder key = new GeneratedKeyHolder();
    db.sql(
            """
        insert into notifications (org_id, sender_id, title, body, scheduled_at)
        values (?, ?, ?, ?, ?)
        """)
        .param(input.orgId())
        .param(sender)
        .param(title)
        .param(body)
        .param(due)
        .update(key);
    long id = Objects.requireNonNull(key.getKey()).longValue();
    for (String recipient : recipients) {
      db.sql("insert into notification_recipients (notification_id, user_id) values (?, ?)")
          .param(id)
          .param(recipient)
          .update();
    }
    return new Receipt(Long.toString(id), timestamp(due));
  }

  static LocalDateTime deliveryTime(Input input, boolean scheduled, LocalDateTime now) {
    if (!scheduled) return now;
    if (input.scheduledAt() == null) throw badRequest("예약 시각을 입력해 주세요.");
    LocalDateTime due = input.scheduledAt().withOffsetSameInstant(ZoneOffset.UTC).toLocalDateTime();
    if (!due.isAfter(now) || due.getYear() > 9999) {
      throw badRequest("미래의 예약 시각을 입력해 주세요.");
    }
    return due;
  }

  void cancel(String sender, long id, String auth) {
    long org =
        db.sql("select org_id from notifications where id = ? and sender_id = ?")
            .param(id)
            .param(sender)
            .query(Long.class)
            .optional()
            .orElseThrow(Notifications::notFound);
    organizations.requireMember(org, sender, auth, null);
    int changed =
        db.sql(
                """
        update notifications set canceled_at = utc_timestamp(6)
        where id = ? and sender_id = ? and scheduled_at > utc_timestamp(6) and canceled_at is null
        """)
            .param(id)
            .param(sender)
            .update();
    if (changed == 0) {
      throw new ApiException(
          HttpStatus.CONFLICT, "NOTIFICATION_NOT_PENDING", "발송 대기 중인 알림만 취소할 수 있습니다.");
    }
  }

  List<InboxItem> inbox(long org, String user, String auth, int page, int size) {
    if (page < 0 || size < 1 || size > 100) throw badRequest("페이지 범위를 확인해 주세요.");
    organizations.requireMember(org, user, auth, null);
    if (!channels(user).webEnabled()) return List.of();
    return db.sql(
            """
        select n.id, n.title, n.body, n.scheduled_at, r.read_at
        from notifications n join notification_recipients r on r.notification_id = n.id
        where n.org_id = ? and r.user_id = ? and n.canceled_at is null and n.scheduled_at <= utc_timestamp(6)
        order by n.scheduled_at desc, n.id desc limit ? offset ?
        """)
        .param(org)
        .param(user)
        .param(size)
        .param((long) page * size)
        .query(
            (row, index) ->
                new InboxItem(
                    row.getString("id"),
                    row.getString("title"),
                    row.getString("body"),
                    timestamp(row.getObject("scheduled_at", LocalDateTime.class)),
                    timestamp(row.getObject("read_at", LocalDateTime.class))))
        .list();
  }

  void read(String user, String auth, long id) {
    long org =
        db.sql(
                """
        select n.org_id from notifications n join notification_recipients r on r.notification_id = n.id
        where n.id = ? and r.user_id = ? and n.canceled_at is null and n.scheduled_at <= utc_timestamp(6)
        """)
            .param(id)
            .param(user)
            .query(Long.class)
            .optional()
            .orElseThrow(Notifications::notFound);
    organizations.requireMember(org, user, auth, null);
    db.sql(
            """
        update notification_recipients set read_at = coalesce(read_at, utc_timestamp(6))
        where notification_id = ? and user_id = ?
        """)
        .param(id)
        .param(user)
        .update();
  }

  private static String required(String raw, int max) {
    String text = raw == null ? "" : raw.strip();
    if (text.isEmpty() || text.codePointCount(0, text.length()) > max) {
      throw badRequest("필수 입력 또는 최대 길이를 확인해 주세요.");
    }
    return text;
  }

  private static String timestamp(LocalDateTime time) {
    return time == null ? null : time.toInstant(ZoneOffset.UTC).toString();
  }

  private static ApiException badRequest(String message) {
    return new ApiException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", message);
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "알림을 찾을 수 없습니다.");
  }
}
