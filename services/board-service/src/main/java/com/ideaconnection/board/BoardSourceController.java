package com.ideaconnection.board;

import com.ideaconnection.common.security.CurrentUser;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
class BoardSourceController {
  private final BoardService board;

  BoardSourceController(BoardService board) {
    this.board = board;
  }

  @PostMapping("/internal/boards/{orgId}/cards")
  ResponseEntity<BoardService.Card> fromMessage(
      @PathVariable long orgId,
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @RequestBody MessageInput input) {
    var result = board.saveMessageCard(orgId, user.id(), input, authorization, requestId);
    return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
        .body(result.card());
  }

  record MessageInput(
      String title, String content, String sourceChannelId, String sourceMessageId) {}
}
