package com.ideaconnection.board;

import com.ideaconnection.common.security.CurrentUser;
import java.time.LocalDate;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/boards/{orgId}")
class BoardController {

  private final BoardService work;

  BoardController(BoardService work) {
    this.work = work;
  }

  @GetMapping("/cards")
  List<BoardService.Card> cards(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId) {
    return work.cards(orgId, user.id(), authorization, requestId);
  }

  @PostMapping("/cards")
  @ResponseStatus(HttpStatus.CREATED)
  BoardService.Card addCard(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @RequestBody CardInput input) {
    return work.saveCard(orgId, user.id(), null, input, authorization, requestId);
  }

  @PutMapping("/cards/{id}")
  BoardService.Card editCard(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @PathVariable long id,
      @RequestBody CardInput input) {
    return work.saveCard(orgId, user.id(), id, input, authorization, requestId);
  }

  @PatchMapping("/cards/{id}/position")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void swap(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @PathVariable long id,
      @RequestBody MoveInput input) {
    work.swapCards(orgId, user.id(), id, input.swapWithId(), authorization, requestId);
  }

  record MoveInput(long swapWithId) {}

  @DeleteMapping("/cards/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void deleteCard(
      CurrentUser user,
      @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestHeader(name = "X-Request-Id", required = false) String requestId,
      @PathVariable long orgId,
      @PathVariable long id) {
    work.deleteCard(orgId, user.id(), id, authorization, requestId);
  }

  record CardInput(
      String title,
      String description,
      BoardService.Stage stage,
      String assigneeId,
      LocalDate startDate,
      LocalDate dueDate) {}
}
