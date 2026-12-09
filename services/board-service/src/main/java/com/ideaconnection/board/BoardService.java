package com.ideaconnection.board;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import java.time.LocalDate;
import java.util.List;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class BoardService {

  private static final String CARDS =
      "select id, title, description, stage, assignee_id, start_date, due_date, source_channel_id, source_message_id from team_cards";
  private final JdbcClient jdbc;
  private final OrganizationMembershipClient organizations;

  BoardService(JdbcClient jdbc, OrganizationMembershipClient organizations) {
    this.jdbc = jdbc;
    this.organizations = organizations;
  }

  List<Card> cards(long org, String user, String authorization, String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    return jdbc.sql(CARDS + " where org_id = ? order by coalesce(sort_order, id), id")
        .param(org)
        .query(Card.class)
        .list();
  }

  @Transactional
  Card saveCard(
      long org,
      String user,
      Long id,
      BoardController.CardInput input,
      String authorization,
      String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    String title = title(input.title());
    String description = text(input.description(), 4000);
    requireCardDates(input.startDate(), input.dueDate());
    Stage stage = input.stage();
    if (stage == null) {
      throw badRequest("카드 상태를 선택해 주세요.");
    }
    String assignee = text(input.assigneeId(), 64);
    if (!assignee.isEmpty()
        && organizations.findRole(org, assignee, authorization, requestId) == null) {
      throw badRequest("조직 멤버만 담당자로 지정할 수 있습니다.");
    }
    String assigneeId = assignee.isEmpty() ? null : assignee;
    if (id == null) {
      id =
          insert(
              jdbc.sql(
                      """
          insert into team_cards (org_id, title, description, stage, assignee_id, start_date, due_date)
          values (?, ?, ?, ?, ?, ?, ?)
          """)
                  .param(org)
                  .param(title)
                  .param(description)
                  .param(stage.name())
                  .param(assigneeId)
                  .param(input.startDate())
                  .param(input.dueDate()));
    } else {
      requireUpdated(
          jdbc.sql(
                  """
          update team_cards set title = ?, description = ?, stage = ?, assignee_id = ?,
            start_date = ?, due_date = ?
          where org_id = ? and id = ?
          """)
              .param(title)
              .param(description)
              .param(stage.name())
              .param(assigneeId)
              .param(input.startDate())
              .param(input.dueDate())
              .param(org)
              .param(id)
              .update());
    }
    return card(org, id);
  }

  private Card card(long org, long id) {
    return jdbc.sql(CARDS + " where org_id = ? and id = ?")
        .param(org)
        .param(id)
        .query(Card.class)
        .single();
  }

  @Transactional
  SourceCard saveMessageCard(
      long org,
      String user,
      BoardSourceController.MessageInput input,
      String authorization,
      String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    String channel = text(input.sourceChannelId(), 64);
    String message = text(input.sourceMessageId(), 64);
    if (channel.isEmpty() || message.isEmpty()) {
      throw badRequest("원본 채널과 메시지가 필요합니다.");
    }
    String title = title(input.title());
    String content = text(input.content(), 4000);
    try {
      long id =
          insert(
              jdbc.sql(
                      """
          insert into team_cards (org_id, title, description, stage, source_channel_id, source_message_id)
          values (?, ?, ?, ?, ?, ?)
          """)
                  .param(org)
                  .param(title)
                  .param(content)
                  .param(Stage.TODO.name())
                  .param(channel)
                  .param(message));
      return new SourceCard(card(org, id), true);
    } catch (DuplicateKeyException duplicate) {
      Card existing =
          jdbc.sql(CARDS + " where org_id = ? and source_message_id = ? for update")
              .param(org)
              .param(message)
              .query(Card.class)
              .optional()
              .orElseThrow(() -> duplicate);
      return new SourceCard(existing, false);
    }
  }

  record SourceCard(Card card, boolean created) {}

  @Transactional
  void swapCards(
      long org, String user, long first, long second, String authorization, String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    if (first == second) throw badRequest("서로 다른 카드를 선택해 주세요.");
    List<CardOrder> rows =
        jdbc.sql(
                """
        select id, stage, coalesce(sort_order, id) as position
        from team_cards where org_id = ? and id in (?, ?) order by id for update
        """)
            .param(org)
            .param(first)
            .param(second)
            .query(CardOrder.class)
            .list();
    if (rows.size() != 2) throw notFound();
    CardOrder left = rows.get(0), right = rows.get(1);
    if (!left.stage().equals(right.stage())) throw badRequest("같은 컬럼 안에서 순서를 바꿀 수 있습니다.");
    jdbc.sql(
            """
        update team_cards set sort_order = case when id = ? then ? else ? end
        where org_id = ? and id in (?, ?)
        """)
        .param(left.id())
        .param(right.position())
        .param(left.position())
        .param(org)
        .param(left.id())
        .param(right.id())
        .update();
  }

  private record CardOrder(long id, String stage, long position) {}

  void deleteCard(long org, String user, long id, String authorization, String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    requireUpdated(
        jdbc.sql("delete from team_cards where org_id = ? and id = ?")
            .param(org)
            .param(id)
            .update());
  }

  private static long insert(JdbcClient.StatementSpec statement) {
    GeneratedKeyHolder key = new GeneratedKeyHolder();
    statement.update(key);
    return java.util.Objects.requireNonNull(key.getKey()).longValue();
  }

  private static void requireUpdated(int count) {
    if (count == 0) {
      throw notFound();
    }
  }

  static void requireCardDates(LocalDate start, LocalDate due) {
    if ((start != null && (start.getYear() < 1000 || start.getYear() > 9999))
        || (due != null && (due.getYear() < 1000 || due.getYear() > 9999))
        || (start != null && due != null && due.isBefore(start))) {
      throw badRequest("시작일과 마감일을 확인해 주세요.");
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

  enum Stage {
    TODO,
    IN_PROGRESS,
    DONE
  }

  record Card(
      String id,
      String title,
      String description,
      Stage stage,
      String assigneeId,
      LocalDate startDate,
      LocalDate dueDate,
      String sourceChannelId,
      String sourceMessageId) {}
}
