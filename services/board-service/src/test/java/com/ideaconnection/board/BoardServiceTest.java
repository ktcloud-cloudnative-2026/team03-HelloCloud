package com.ideaconnection.board;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class BoardServiceTest {

  @Test
  void rejectsCardDatesThatRunBackwards() {
    LocalDate start = LocalDate.of(2026, 12, 9);
    assertThatThrownBy(() -> BoardService.requireCardDates(start, start.minusDays(1)))
        .isInstanceOf(ApiException.class);
    BoardService.requireCardDates(start, start);
  }

  @Test
  void refusesAssigneesOutsideTheOrganizationBeforeWriting() {
    JdbcClient jdbc = mock(JdbcClient.class);
    BoardService board = new BoardService(jdbc, mock(OrganizationMembershipClient.class));
    var card =
        new BoardController.CardInput("업무", "", BoardService.Stage.TODO, "outsider", null, null);

    assertThatThrownBy(() -> board.saveCard(1, "member", null, card, "Bearer test", "req"))
        .isInstanceOf(ApiException.class)
        .hasMessageContaining("조직 멤버만");
    verifyNoInteractions(jdbc);
  }
}
