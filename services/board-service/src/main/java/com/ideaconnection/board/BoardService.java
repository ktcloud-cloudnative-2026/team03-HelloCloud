package com.ideaconnection.board;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class BoardService {

  private static final String CARDS =
      "select id, title, description, stage, assignee_id from team_cards";
  private final JdbcClient jdbc;
  private final OrganizationMembershipClient organizations;

  BoardService(JdbcClient jdbc, OrganizationMembershipClient organizations) {
    this.jdbc = jdbc;
    this.organizations = organizations;
  }

  List<Card> cards(long org, String user, String authorization, String requestId) {
    organizations.requireMember(org, user, authorization, requestId);
    return jdbc.sql(CARDS + " where org_id = ? order by id").param(org).query(Card.class).list();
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
    String description = text(input.description(), 2000);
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
          insert into team_cards (org_id, title, description, stage, assignee_id)
          values (?, ?, ?, ?, ?)
          """)
                  .param(org)
                  .param(title)
                  .param(description)
                  .param(stage.name())
                  .param(assigneeId));
    } else {
      requireUpdated(
          jdbc.sql(
                  """
          update team_cards set title = ?, description = ?, stage = ?, assignee_id = ?
          where org_id = ? and id = ?
          """)
              .param(title)
              .param(description)
              .param(stage.name())
              .param(assigneeId)
              .param(org)
              .param(id)
              .update());
    }
    return new Card(id.toString(), title, description, stage, assigneeId);
  }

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

  record Card(String id, String title, String description, Stage stage, String assigneeId) {}
}
