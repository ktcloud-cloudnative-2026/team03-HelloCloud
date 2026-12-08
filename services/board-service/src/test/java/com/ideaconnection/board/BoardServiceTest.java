package com.ideaconnection.board;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.common.security.OrganizationMembershipClient;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class BoardServiceTest {

  @Test
  void refusesAssigneesOutsideTheOrganizationBeforeWriting() {
    JdbcClient jdbc = mock(JdbcClient.class);
    BoardService board = new BoardService(jdbc, mock(OrganizationMembershipClient.class));
    var card = new BoardController.CardInput("업무", "", BoardService.Stage.TODO, "outsider");

    assertThatThrownBy(() -> board.saveCard(1, "member", null, card, "Bearer test", "req"))
        .isInstanceOf(ApiException.class)
        .hasMessageContaining("조직 멤버만");
    verifyNoInteractions(jdbc);
  }
}
